"""把一轮用户消息变成结构化请求，按需组装提示词，并给出本轮处理计划。

分工：

* ``unified_chat.plan_turn`` 只做「有哪些动作、按什么顺序」的初判；
* 本模块把它补成结构化请求：动作、顺序、前置条件、限制、难度与范围，
  再按这张表挑选 ``prompt_parts`` 的块，拼出本轮的提示词，并记录实际加入了哪些块；
* 计划句（``TurnRequest.plan``）由程序生成，和提示词同源，不会互相矛盾。

本模块不写文件、不请求模型、不改题库。
"""

import re
from dataclasses import dataclass, field

import prompt_parts as parts
from unified_chat import (MATERIAL_INTAKE, ORGANIZE_MISTAKE, ORGANIZE_NOTE, PRACTICE,
                          QUESTION, difficulty, library_then_generate)

# 动作的中文名与一句话说明；顺序沿用 ChatPlan.actions 的顺序。
ACTION_LABELS = {
    ORGANIZE_MISTAKE: "错题登记",
    ORGANIZE_NOTE: "笔记整理",
    PRACTICE: "练习",
    QUESTION: "答疑",
    MATERIAL_INTAKE: "资料入库",
}

# 难度的程序判定在 unified_chat.difficulty：更难 / 跨分支只能自行生成。
# 依赖前文的省略式表达：由程序给出白名单，模型只能在白名单内提出动作。
_FOLLOW_UP = re.compile(r"^(?:继续|接着|然后呢?|按刚才|照刚才|就按你说的|还是那样|同上|再来|下一步)[。！？!?.…\s]*$")
_NO_ANSWER = re.compile(r"(?:不要|别|不用|先别|先不要|暂时不要).{0,6}(?:给|告诉).{0,4}(?:答案|结果|解析)")
_ONE_STEP = re.compile(r"一次(?:只)?(?:给)?一?步|一步一步|别一次给完|慢慢引导")


@dataclass(frozen=True)
class Condition:
    """一步动作的前置条件。``requires`` 是程序可校验的键，``text`` 给模型看。"""

    action: str
    requires: str
    text: str

    def to_dict(self):
        return {"action": self.action, "requires": self.requires, "text": self.text}


@dataclass
class TurnRequest:
    """一轮请求的结构化描述：动作、顺序、条件、限制、附加内容。"""

    actions: tuple = ()
    practice_mode: str = "library"
    practice_count: int = 1
    difficulty: str = "similar"
    math: bool = False
    topic: str = None
    conditions: tuple = ()
    limits: dict = field(default_factory=dict)
    parts: tuple = ()
    prompt: str = ""
    plan: str = ""
    deferred_to_model: bool = False
    missing: tuple = ()
    task: str = None
    source_text: str = ""

    @property
    def labels(self):
        return tuple(ACTION_LABELS.get(action, action) for action in self.actions)

    def to_dict(self):
        return {
            "actions": list(self.labels),
            "action_keys": list(self.actions),
            "order": list(self.labels),
            "practice": {"mode": self.practice_mode, "count": self.practice_count},
            "difficulty": self.difficulty,
            "math": self.math,
            "topic": self.topic,
            "conditions": [condition.to_dict() for condition in self.conditions],
            "limits": dict(self.limits),
            "parts": [{"key": key, "label": parts.part_label(key)} for key in self.parts],
            "plan": self.plan,
            "deferred_to_model": self.deferred_to_model,
            "missing": list(self.missing),
        }


def _practice_action_text(request):
    count = request.practice_count
    unit = f"{count} 道" if count > 1 else "1 道"
    if request.practice_mode == "library_then_generate":
        return f"先查题库，没有匹配题目时再自行出 {unit}同知识点练习（标明 AI 生成，不入库）"
    if request.practice_mode == "generate":
        suffix = f"，方向：{parts.MATH_PRACTICE_LABELS.get(request.difficulty, '相近难度')}" if request.math else ""
        return f"自行出 {unit}同知识点练习（标明 AI 生成，不入库{suffix}）"
    return f"从已核对资料题库选题 {unit}"


def _action_text(action, request):
    if action == ORGANIZE_MISTAKE:
        return "核对原题、用户原答案与实际卡住步骤、正确答案和错因的依据，依据充分时调用 save_mistake 保存"
    if action == ORGANIZE_NOTE:
        return "把原稿整理成完整 Markdown，资料足够时调用 save_note 保存"
    if action == PRACTICE:
        return _practice_action_text(request)
    if action == MATERIAL_INTAKE:
        return "先整理成预览，等用户在网页核对来源、题目与答案后再确认入库"
    return "按一次一步引导，检查用户已写出的内容后只给下一步提示"


def _turn_block(request):
    """把结构化请求写成模型可读、也可给用户核对的一段。"""
    lines = ["【本轮请求 · 程序解析】"]
    if request.deferred_to_model:
        lines.append("本轮用户依赖前文表述动作；按上下文判断，但只能在下面列出的动作与工具范围内进行，"
                     "无法确定时按答疑处理并向用户确认。")
    lines.append("动作与顺序：")
    for index, action in enumerate(request.actions, 1):
        lines.append(f"{index}) {ACTION_LABELS.get(action, action)}：{_action_text(action, request)}")
    if not request.actions:
        lines.append("（无明确动作：按通用答疑处理）")
    if request.conditions:
        lines.append("前置条件：")
        for condition in request.conditions:
            lines.append(f"- {condition.text}")
    else:
        lines.append("前置条件：无，按上面的顺序依次执行。")
    limits = []
    if request.limits.get("one_step"):
        limits.append("一次只引导一步，不一次性给出完整解法")
    if request.limits.get("no_answer"):
        limits.append("先不给答案和完整解法")
    if request.limits.get("no_auto_store"):
        limits.append("生成的练习不自动入库")
    if request.limits.get("count"):
        limits.append(f"练习数量 {request.limits['count']} 道")
    if request.limits.get("attachment_optional"):
        limits.append("附件可选，没有附件也能继续")
    lines.append("本轮限制：" + ("；".join(limits) if limits else "沿用通用规则。") + "。")
    if request.missing:
        lines.append("缺少的关键条件：" + "；".join(request.missing) + "。先用一句话问清再继续，不臆造。")
    lines.append("按顺序完成，不要只做前半部分，也不要请用户再发一次同样的要求；"
                 "每一步开始前确认没有被停止。")
    return "\n".join(lines)


def _parts_for(request):
    """挑选本轮要加入的分块，顺序固定：通用在 messages[0]，其余按下面的顺序。"""
    keys = ["turn"]
    if QUESTION in request.actions or ORGANIZE_MISTAKE in request.actions:
        keys.append("qa")
    if request.actions and ORGANIZE_NOTE in request.actions:
        keys.append("note")
    if ORGANIZE_MISTAKE in request.actions:
        keys.append("mistake")
    if PRACTICE in request.actions:
        if request.practice_mode == "library_then_generate":
            keys.append("practice_library_then_generate")
        elif request.practice_mode == "generate":
            keys.append("practice")
    if request.math and PRACTICE in request.actions and request.practice_mode != "library":
        keys.append("math:" + request.difficulty)
    return tuple(keys)


def _block_text(key, request):
    if key == "turn":
        return _turn_block(request)
    if key == "qa":
        return parts.QA
    if key == "qa_review_images":
        return parts.QA_REVIEW_IMAGES
    if key == "note":
        return parts.NOTE
    if key == "mistake":
        return parts.MISTAKE
    if key == "practice":
        return parts.PRACTICE_OWN
    if key == "practice_library_then_generate":
        return parts.LIBRARY_THEN_GENERATE
    if key.startswith("math:"):
        return parts.math_appendix(key.split(":", 1)[1], request.source_text)
    return ""


def _plan_sentence(request):
    """一句处理计划：先给用户看，再执行。"""
    actions = request.actions
    count = request.practice_count
    count_word = {1: "一", 2: "两", 3: "三", 4: "四", 5: "五"}.get(count, str(count))
    unit = f"{count_word}道" if count > 1 else "一道"
    if request.deferred_to_model:
        return "我先按上下文判断你要做什么，再按这个顺序处理。"
    if not actions:
        return "我先看这道题的已知条件和你写到哪一步，再给下一步提示。"
    if actions == (QUESTION,):
        return "我先检查你这一步，再给你下一步提示。"
    if ORGANIZE_MISTAKE in actions and PRACTICE in actions:
        if request.practice_mode == "generate":
            return f"我先核对并记下这道错题，记好后再给你{unit}同类题。"
        return f"我先核对并记下这道错题，记好后再从题库选{unit}练习题。"
    if ORGANIZE_MISTAKE in actions:
        return "我先核对这道错题的题干、你的答案和错因，依据够才记入错题本。"
    if ORGANIZE_NOTE in actions and PRACTICE in actions:
        return f"我先把这份原稿整理成完整笔记，再给你{unit}同类题。"
    if ORGANIZE_NOTE in actions:
        return "我先把这份原稿整理成完整笔记并保存。"
    if MATERIAL_INTAKE in actions:
        return "我先把这份资料整理成预览，等你核对后再入库。"
    if PRACTICE in actions:
        if request.practice_mode == "library_then_generate":
            return "我先查题库，找不到合适的再按这个知识点给你出一道。"
        if request.practice_mode == "generate":
            if request.difficulty == "harder":
                return f"我把条件放得更一般一点，再给你出{unit}更难的同类题。"
            if request.difficulty == "cross_branch":
                return f"我换到另一个数学分支给你出{unit}拓展题，先只给题干和第一步。"
            return f"我按这个知识点给你出{unit}相近难度的题，先只给题干和第一步。"
        return f"我从题库里挑{unit}同知识点的题，先只给题干。"
    return "我按你在消息里说的顺序处理。"


def _missing(request, text, has_attachment):
    """缺少关键条件时列出要问的内容（只记一笔，追问措辞由模型按块规则给出）。"""
    missing = []
    if PRACTICE in request.actions and request.practice_mode != "library" and not request.topic:
        if not re.search(r"这题|这道|当前题|刚才那|上面那|这道题", text):
            missing.append("要练的知识点或当前题")
    if ORGANIZE_MISTAKE in request.actions and not has_attachment and len(text) <= 8:
        missing.append("错题的原题、你的答案或错因")
    return tuple(missing)


def build(plan, *, text="", task=None, has_attachment=False, review=False, topic=None):
    """由 ``unified_chat.ChatPlan`` 生成结构化请求与组装后的提示词。"""
    text = text or ""
    actions = list(plan.actions)
    if plan.material_intake and MATERIAL_INTAKE not in actions:
        actions.append(MATERIAL_INTAKE)
    mode = plan.practice_mode
    if PRACTICE in actions and library_then_generate(text):
        mode = "library_then_generate"
    math = bool(re.search(r"数学|导数|积分|极限|矩阵|行列式|概率|数列|方程|函数|几何|三角|向量|复数",
                          text)) or bool(topic)
    request = TurnRequest(
        actions=tuple(actions),
        practice_mode=mode if PRACTICE in actions else "library",
        practice_count=max(1, min(5, plan.practice_count or 1)),
        difficulty=difficulty(text),
        math=math,
        topic=topic,
        task=task,
        source_text=text,
    )
    conditions = []
    if PRACTICE in actions and plan.deferred_practice:
        if ORGANIZE_MISTAKE in actions:
            conditions.append(Condition(
                action=PRACTICE, requires="save_success",
                text="第 2 步必须等第 1 步的 save_mistake 返回 ok 且 saved/duplicate 为真后才能开始；"
                     "保存没有成功时先说明还缺什么，不要接着出题。"))
        else:
            conditions.append(Condition(
                action=PRACTICE, requires="organize_done",
                text="第 2 步必须等第 1 步整理完成后才能开始；整理没有结果时先说明原因。"))
    if PRACTICE in actions and mode == "library_then_generate":
        conditions.append(Condition(
            action=PRACTICE, requires="library_empty",
            text="先完成题库查询；只有查询失败或返回没有匹配题目时，才可自行生成，并说明题库没有匹配题目。"))
    limits = {
        "one_step": True,
        "no_answer": bool(PRACTICE in actions or _NO_ANSWER.search(text) or _ONE_STEP.search(text)),
        "no_auto_store": PRACTICE in actions,
        "count": request.practice_count if PRACTICE in actions else 0,
        "attachment_optional": True,
    }
    deferred = bool(_FOLLOW_UP.match(text.strip()))
    keys = list(_parts_for(request))
    if review:
        # 复习场景按需加入作答图片规则，紧跟在答疑之后。
        if "qa" not in keys:
            keys.insert(1, "qa")
        keys.insert(keys.index("qa") + 1, "qa_review_images")
    request.conditions = tuple(conditions)
    request.limits = limits
    request.parts = tuple(keys)
    request.deferred_to_model = deferred
    request.missing = _missing(request, text, has_attachment)
    request.prompt = "\n\n".join(block for block in (_block_text(key, request) for key in request.parts) if block)
    request.plan = _plan_sentence(request)
    return request
