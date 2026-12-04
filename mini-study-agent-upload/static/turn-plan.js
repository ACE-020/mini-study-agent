"use strict";
/* 本轮处理计划：先把一句计划作为独立的实时消息显示出来，再执行。
 *
 * 数据来源：agent 在每轮开始时 token.report(plan, phase="plan")，前端轮询已有的
 * /api/operation?request_id=…（见 ocr-progress.js）即可拿到。计划条同时写进
 * 消息区（article.message.plan）与操作栏（small.turn-plan-line）；操作栏里本来就有
 * 「停止并编辑」，因此计划一出现就能停止。
 *
 * 只有 chat 类型的操作才显示计划；本轮结束时（busy 变 false）自动移除，不会留在历史里。
 */
let turnPlanTimer = null;
let turnPlanOperation = null;

function turnPlanMessages(view) {
  return view ? $(`#${view}-messages`) : null;
}

function turnPlanCard(view) {
  const container = turnPlanMessages(view);
  if (!container) return null;
  let card = container.querySelector("[data-turn-plan]");
  if (card) return card;
  card = make("article", "message plan");
  card.dataset.turnPlan = "1";
  card.append(make("div", "message-label", "本轮计划"), make("div", "message-plan-body", ""));
  container.append(card);
  return card;
}

function showTurnPlan(view, text) {
  if (!text) return;
  const card = turnPlanCard(view);
  if (card) {
    const body = card.querySelector(".message-plan-body");
    if (body && body.textContent !== text) body.textContent = text;
    const container = turnPlanMessages(view);
    if (container) container.scrollTop = container.scrollHeight;
  }
  const bar = view ? $(`#${view}-operation`) : null;
  if (bar) {
    let line = bar.querySelector(".turn-plan-line");
    if (!line) {
      line = make("small", "turn-plan-line");
      line.setAttribute("role", "status");
      bar.append(line);
    }
    if (line.textContent !== text) line.textContent = text;
  }
}

function clearTurnPlan() {
  clearTimeout(turnPlanTimer);
  turnPlanTimer = null;
  turnPlanOperation = null;
  document.querySelectorAll("[data-turn-plan]").forEach((node) => node.remove());
  document.querySelectorAll(".turn-plan-line").forEach((node) => node.remove());
}

function watchTurnPlan() {
  const operation = state.busy && state.operation && state.operation.type === "chat" ? state.operation : null;
  if (!operation) {
    if (turnPlanOperation || document.querySelector("[data-turn-plan]")) clearTurnPlan();
    return;
  }
  if (turnPlanOperation === operation) return;
  clearTurnPlan();
  turnPlanOperation = operation;
  const view = operation.view || state.view;
  // 切换到别的对话时不要把这条计划画到别人的对话里。
  const visible = () => !operation.conversationId
    || typeof conversationStore === "undefined"
    || conversationStore.activeId === operation.conversationId;
  const tick = async () => {
    if (state.operation !== operation || !state.busy) return;
    if (operation.planText && visible()) showTurnPlan(view, operation.planText);
    try {
      const result = await api("/api/operation?request_id=" + encodeURIComponent(operation.id));
      if (state.operation !== operation) return;
      const progress = result.progress || {};
      if (progress.plan) {
        operation.planText = progress.plan;
        if (visible()) showTurnPlan(view, progress.plan);
      }
      // 后续步骤的实时进度：计划条换成当前这一步，计划本身留在消息区。
      if (progress.phase && progress.phase !== "plan" && progress.message) {
        const bar = $(`#${view}-operation`);
        const line = bar && bar.querySelector(".turn-plan-line");
        if (line) line.textContent = progress.message;
      }
      // 请求已经结束（计划已拿到，或者根本没等到计划）：不必再每 600ms 空轮询一次。
      if (!result.active && (operation.planText || progress.started === false)) return;
    } catch (error) { /* 轮询失败不影响本轮请求本身 */ }
    if (state.operation === operation && state.busy) turnPlanTimer = setTimeout(tick, 600);
  };
  tick();
}
