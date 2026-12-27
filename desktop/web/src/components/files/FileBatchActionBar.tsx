import { useState } from "react";
import type { BatchMovePlanResponse } from "../../api/types";
import { Modal } from "../ui";

export default function FileBatchActionBar({
  selectedPaths,
  undoToken,
  undoMovedCount,
  onClearSelection,
  onSendSelectedToCodex,
  onPlanMove,
  onApplyMove,
  onUndoMove,
  onDismissUndo,
  onTrashSelected,
}: {
  selectedPaths: string[];
  undoToken: string | null;
  undoMovedCount: number;
  onClearSelection: () => void;
  onSendSelectedToCodex: (paths: string[]) => void;
  onPlanMove: (paths: string[], targetDir: string) => Promise<BatchMovePlanResponse | null>;
  onApplyMove: (planId: string) => Promise<void>;
  onUndoMove: (undoToken: string) => Promise<void>;
  onDismissUndo: () => void;
  onTrashSelected: (paths: string[]) => Promise<void>;
}) {
  const [moveOpen, setMoveOpen] = useState(false);
  const [targetDir, setTargetDir] = useState("");
  const [plan, setPlan] = useState<BatchMovePlanResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [trashConfirmOpen, setTrashConfirmOpen] = useState(false);

  const handleGeneratePlan = async () => {
    const clean = targetDir.trim();
    if (!clean) return;
    setBusy(true);
    try {
      const next = await onPlanMove(selectedPaths, clean);
      if (next) setPlan(next);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmApply = async () => {
    if (!plan) return;
    setBusy(true);
    try {
      await onApplyMove(plan.plan_id);
      setPlan(null);
      setMoveOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmTrash = async () => {
    setBusy(true);
    try {
      await onTrashSelected(selectedPaths);
      setTrashConfirmOpen(false);
    } finally {
      setBusy(false);
    }
  };

  if (selectedPaths.length === 0 && !undoToken) return null;

  return (
    <>
      {undoToken && (
        <div className="fm-undo-bar" role="status">
          <span>已完成 {undoMovedCount} 个文件批量移动，可一键逆序还原。</span>
          <div className="fm-bar-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void onUndoMove(undoToken)}
            >
              一键撤销
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onDismissUndo}
            >
              忽略
            </button>
          </div>
        </div>
      )}

      {selectedPaths.length > 0 && (
        <div className="fm-batch-bar">
          <div className="fm-batch-info">
            <strong>已选 {selectedPaths.length} 项</strong>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onClearSelection}
            >
              清空选择
            </button>
          </div>
          <div className="fm-bar-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onSendSelectedToCodex(selectedPaths)}
            >
              交给 Codex ({selectedPaths.length})
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setPlan(null);
                setMoveOpen(true);
              }}
            >
              批量移动 (Dry-Run)
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setTrashConfirmOpen(true)}
            >
              移至废纸篓
            </button>
          </div>
        </div>
      )}

      {moveOpen && (
        <Modal
          title={`批量移动 Dry-Run 计划（已选 ${selectedPaths.length} 项）`}
          onClose={() => setMoveOpen(false)}
        >
          <div className="fm-modal-stack">
            <label className="fm-field-label">目标目录绝对路径</label>
            <div className="fm-modal-row">
              <input
                type="text"
                className="input"
                placeholder="例如 ~/Documents/整理归档"
                value={targetDir}
                onChange={(e) => setTargetDir(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy || !targetDir.trim()}
                onClick={() => void handleGeneratePlan()}
              >
                {busy ? "计算中…" : "生成计划"}
              </button>
            </div>

            {plan && (
              <div className="fm-plan-box">
                <div className="fm-plan-summary">
                  可移动 <strong>{plan.movable_count}</strong> 项 · 冲突{" "}
                  <strong>{plan.conflict_count}</strong> 项
                </div>
                <div className="fm-plan-list">
                  {plan.items.map((item) => (
                    <div key={item.src} className="fm-plan-item mono">
                      <div>
                        {item.src} → {item.dst}
                      </div>
                      {item.conflict && (
                        <div className="fm-plan-conflict">
                          冲突跳过：{item.conflict_reason}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                <div className="fm-modal-footer">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setMoveOpen(false)}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy || !plan.can_apply}
                    onClick={() => void handleConfirmApply()}
                  >
                    确认执行移动 ({plan.movable_count})
                  </button>
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {trashConfirmOpen && (
        <Modal
          title="二次确认：移至系统废纸篓"
          onClose={() => setTrashConfirmOpen(false)}
        >
          <div className="fm-modal-stack">
            <p>
              即将把 <strong>{selectedPaths.length}</strong> 个文件移至系统废纸篓/回收站（不会永久删除，可在系统废纸篓恢复）。
            </p>
            <div className="fm-plan-list">
              {selectedPaths.slice(0, 20).map((p) => (
                <div key={p} className="mono fm-plan-item">
                  {p}
                </div>
              ))}
              {selectedPaths.length > 20 && (
                <div className="faint">… 另有 {selectedPaths.length - 20} 个文件</div>
              )}
            </div>
            <div className="fm-modal-footer">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setTrashConfirmOpen(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() => void handleConfirmTrash()}
              >
                {busy ? "处理中…" : `确认移至废纸篓 (${selectedPaths.length})`}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
