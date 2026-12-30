/** 何を待っている状態か */
export const WAIT_KINDS = ["reply", "estimate", "result", "confirm", "schedule", "delivery", "other"] as const;
export type WaitKind = (typeof WAIT_KINDS)[number];
export const WAIT_LABELS: Record<WaitKind, string> = {
  reply: "返事待ち",
  estimate: "見積もり待ち",
  result: "結果待ち",
  confirm: "確認待ち",
  schedule: "日程待ち",
  delivery: "届くの待ち",
  other: "その他の待ち",
};
