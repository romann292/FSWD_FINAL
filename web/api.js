/** kind: auth | rejected | unknown (no reply, so the outcome is undecided) */
export class ApiError extends Error {
  constructor(kind, message, status) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}
export async function api(path, body, signal) {
  const limit = AbortSignal.timeout(8000);
  let r, data;
  try {
    r = await fetch("/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + (sessionStorage.token || ""),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: signal ? AbortSignal.any([signal, limit]) : limit,
    });
    data = await r.json();
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ApiError("unknown", "No reply from the observatory");
  }
  if (r.ok) return data;
  if (r.status === 401 && path !== "login") {
    window.dispatchEvent(new Event("umbra-expired"));
    throw new ApiError("auth", "Your session has expired", 401);
  }
  // A gateway failure may hide a committed decision.
  const kind = r.status >= 500 ? "unknown" : "rejected";
  throw new ApiError(kind, data.message || r.statusText, r.status);
}
export const query = (o) =>
  new URLSearchParams(
    Object.entries(o).filter(([, v]) => v !== undefined && v !== ""),
  ).toString();
