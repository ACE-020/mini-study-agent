"""五块提示词的拆分、按轮组装、结构化请求与计划句的离线测试。

模型全部使用替身，不联网、不读凭据；工作目录放在工作区，避免系统临时目录受限。
"""

from pathlib import Path
import shutil
import unittest
import uuid

import prompt_parts
import turn_plan
from cancellation import CancellationToken
from test_core import ScriptedClient, call
from tools import LocalTools
from unified_chat import plan_turn


ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / ".wx-test"
WORK.mkdir(parents=True, exist_ok=True)


def build(text, *, attachment=False, task=None, review=False):
    return turn_plan.build(plan_turn(text, has_attachment=attachment, task=task),
                           text=text, task=task, has_attachment=attachment, review=review)


class PartTests(unittest.TestCase):
    """五块各自独立，且都保留了原来的规则要点。"""

    def test_five_parts_are_distinct_and_keep_original_rules(self):
        blocks = [prompt_parts.COMMON, prompt_parts.QA, prompt_parts.NOTE,
                  prompt_parts.MISTAKE, prompt_parts.PRACTICE_OWN]
        self.assertEqual(len(set(blocks)), 5)
        self.assertIn("资料", prompt_parts.COMMON)
        self.assertIn("执行结果", prompt_parts.COMMON)
        self.assertIn("最多给一个小提示", prompt_parts.QA)
        self.assertIn("当前题优先", prompt_parts.QA)
        self.assertIn("save_note", prompt_parts.NOTE)
        self.assertIn("save_mistake", prompt_parts.MISTAKE)
        self.assertIn("AI 生成", prompt_parts.PRACTICE_OWN)

    def test_old_names_still_import_from_prompts(self):
        import prompts
        self.assertEqual(prompts.STUDY_PROMPT, prompt_parts.STUDY_PROMPT)
        self.assertEqual(prompts.REVIEW_ANSWER_POLICY, prompt_parts.QA_REVIEW_IMAGES)
        self.assertEqual(prompts.GENERATED_PRACTICE_POLICY, prompt_parts.PRACTICE_OWN)
        for name in ("OCR_PROMPT", "IMPORT_PROMPT"):
            self.assertTrue(getattr(prompts, name))


class AssemblyTests(unittest.TestCase):
    """按请求组装：只加需要的块，顺序固定，并把实际加入的块记下来。"""

    def test_question_gets_common_plus_turn_and_qa(self):
        request = build("这题第一步该怎么想？")
        self.assertEqual(request.actions, ("question",))
        self.assertEqual(request.parts, ("turn", "qa"))
        self.assertIn("【本轮请求 · 程序解析】", request.prompt)
        self.assertIn(prompt_parts.QA, request.prompt)
        self.assertNotIn(prompt_parts.NOTE, request.prompt)
        self.assertNotIn(prompt_parts.MISTAKE, request.prompt)
        # 通用块单独放在系统消息里，不重复拼进本轮块
        self.assertNotIn(prompt_parts.COMMON, request.prompt)

    def test_mistake_turn_adds_mistake_part_and_teaching_stays(self):
        request = build("把这道错题整理一下：求 x² 的导数，我写成了 x，正确答案 2x，错在漏了系数。")
        self.assertIn("organize_mistake", request.actions)
        self.assertIn("qa", request.parts)
        self.assertIn("mistake", request.parts)
        self.assertNotIn("practice", request.parts)
        self.assertIn(prompt_parts.MISTAKE, request.prompt)

    def test_note_turn_adds_note_part_only(self):
        request = build("整理这节课堂笔记")
        self.assertEqual(request.actions, ("organize_note",))
        self.assertIn("note", request.parts)
        self.assertNotIn("mistake", request.parts)

    def test_practice_after_mistake_has_save_condition(self):
        request = build("整理这道错题，再出两道类似题")
        self.assertEqual(request.actions, ("organize_mistake", "practice"))
        self.assertEqual(request.conditions[0].requires, "save_success")
        self.assertIn("前置条件", request.prompt)
        self.assertIn("save_mistake", request.prompt)
        self.assertEqual(request.limits["count"], 2)
        self.assertTrue(request.limits["no_auto_store"])

    def test_library_then_generate_is_a_condition_not_a_shortcut(self):
        request = build("先查题库，找不到再自己编一道")
        self.assertEqual(request.practice_mode, "library_then_generate")
        self.assertEqual(request.conditions[0].requires, "library_empty")
        self.assertIn("practice_library_then_generate", request.parts)
        self.assertIn(prompt_parts.LIBRARY_THEN_GENERATE, request.prompt)

    def test_math_difficulty_selects_the_matching_appendix(self):
        similar = build("出两道类似的导数题")
        harder = build("出两道更难的导数题")
        cross = build("出一道跨分支的导数题")
        self.assertEqual(similar.difficulty, "similar")
        self.assertEqual(harder.difficulty, "harder")
        self.assertEqual(cross.difficulty, "cross_branch")
        self.assertIn("math:harder", harder.parts)
        self.assertIn(prompt_parts.MATH_PRACTICE["harder"], harder.prompt)
        self.assertIn(prompt_parts.MATH_PRACTICE["cross_branch"], cross.prompt)

    def test_review_turn_adds_the_answer_image_rule(self):
        request = build("我这一步对吗", task="review", review=True)
        self.assertIn("qa_review_images", request.parts)
        self.assertIn(prompt_parts.QA_REVIEW_IMAGES, request.prompt)


class PlanSentenceTests(unittest.TestCase):
    """计划句由程序生成，和组装用的是同一份结构化请求。"""

    def test_plan_matches_the_examples_in_the_spec(self):
        self.assertEqual(build("这题第一步该怎么想？").plan,
                         "我先检查你这一步，再给你下一步提示。")
        self.assertEqual(build("整理这道错题，再出两道类似题").plan,
                         "我先核对并记下这道错题，记好后再给你两道同类题。")

    def test_plan_names_sources_and_limits(self):
        self.assertIn("题库", build("整理这道错题，记好后再从题库选一道").plan)
        self.assertIn("数学分支", build("出一道跨分支的题").plan)
        self.assertIn("预览", build("把这页练习册入库").plan)

    def test_follow_up_expression_is_flagged_for_model_but_validated_by_program(self):
        request = build("继续")
        self.assertTrue(request.deferred_to_model)
        self.assertIn("按上下文判断", request.prompt)
        self.assertIn("按上下文判断", request.plan)


class AgentPlanTests(unittest.TestCase):
    """每轮开始时把计划作为独立状态实时报给界面。"""

    def setUp(self):
        self.directory = WORK / ("prompt-parts-" + uuid.uuid4().hex[:12])
        self.directory.mkdir(parents=True, exist_ok=True)
        self.addCleanup(shutil.rmtree, self.directory, True)
        self.tools = LocalTools(self.directory)

    def test_agent_reports_plan_before_calling_the_model(self):
        from agent import StudyAgent
        client = ScriptedClient([{"role": "assistant", "content": "先看指数这一项。"}])
        agent = StudyAgent(client, self.tools)
        token = CancellationToken()
        agent.run("这题第一步该怎么想？", cancel_token=token)
        self.assertEqual(token.progress.get("phase"), "plan")
        self.assertEqual(token.progress.get("plan"), "我先检查你这一步，再给你下一步提示。")
        detail = token.progress.get("plan_detail")
        self.assertEqual(detail["actions"], ["答疑"])
        self.assertEqual([item["key"] for item in detail["parts"]], ["turn", "qa"])
        self.assertIsNotNone(agent.turn_request)
        # 计划只给界面看，不进入送给模型的消息
        self.assertNotIn("计划：", str(client.requests[0]))

    def test_stop_is_checked_right_after_the_plan(self):
        from agent import StudyAgent
        client = ScriptedClient([])
        token = CancellationToken()
        token.cancel()
        from cancellation import OperationCancelled
        with self.assertRaises(OperationCancelled):
            StudyAgent(client, self.tools).run("这题第一步该怎么想？", cancel_token=token)

    def test_saved_mistake_then_practice_uses_the_save_success_condition(self):
        from agent import StudyAgent
        client = ScriptedClient([
            call("save_mistake", {"question": "求 x² 的导数", "user_answer": "x",
                                  "correct_answer": "2x", "reason": "漏了系数 2", "topic": "导数"}),
            {"role": "assistant", "content": "已收录。先看指数这一项，你会怎么写？"},
            {"role": "assistant", "content": "**AI 生成练习（未入库）**\n\n求 x³ 的导数，第一步写什么？"},
        ])
        agent = StudyAgent(client, self.tools)
        answer = agent.run("整理这道错题，再出一道类似题")
        self.assertIn("已收录", answer)
        self.assertIn("AI 生成", answer)
        self.assertEqual(agent.turn_request.conditions[0].requires, "save_success")


    def test_library_then_generate_is_not_refused_when_no_topic_is_known(self):
        """「先查题库，找不到再自己编」是出题请求，没有现成知识点也不能退回“不自行编题”。"""
        from agent import StudyAgent
        client = ScriptedClient([{"role": "assistant", "content": "**AI 生成练习（未入库）**\n\n求 x⁴ 的导数，第一步写什么？"}])
        agent = StudyAgent(client, self.tools)
        answer = agent.run("先查题库，找不到再自己编一道")
        self.assertIn("AI 生成", answer)
        self.assertNotIn("不自行编题", answer)
        self.assertEqual(agent.turn_request.practice_mode, "library_then_generate")

    def test_multi_count_practice_returns_that_many_picked_exercises(self):
        """计划写了“三道”就必须真给三道，不能只给第一道。"""
        from agent import StudyAgent
        self.tools.bank.add("测试资料", [
            {"number": "1", "topic": "导数", "question": "求 y=x² 的导数", "answer": "2x"},
            {"number": "2", "topic": "导数", "question": "求 y=x³ 的导数", "answer": "3x²"},
            {"number": "3", "topic": "导数", "question": "求 y=sin x 的导数", "answer": "cos x"},
        ], {})
        agent = StudyAgent(ScriptedClient([]), self.tools)
        agent.current_topic = "导数"
        answer = agent.run("再来三道导数练习题")
        self.assertIn("选出 3 道", answer)
        self.assertEqual(answer.count("\n\n2. "), 1)
        self.assertIn("3. ", answer)
        self.assertIn("求 y=sin x 的导数", answer)


if __name__ == "__main__":
    unittest.main()
