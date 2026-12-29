export type Request = { action: string; args: unknown; viewerId: number | null };

export const resetDemo: (() => void) | null = null;

export async function send(request: Request): Promise<unknown> {
  const res = await fetch("./actions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  });
  return res.json();
}
