import { useCallback, useEffect, useRef, useState } from "react";
import { api, query } from "./api.js";
/** Remote campaign lifecycle: loads, polls every 4 s, drops stale replies. */
export function useNight(id, at) {
  const [state, set] = useState({ night: null, error: "", for: "" });
  const turn = useRef(0),
    shown = useRef(null);
  const tag = id + "@" + (at ?? "live");
  const refresh = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const night = await api("api/night/" + id + "?" + query({ at }));
      if (mine === turn.current) set({ night, error: "", for: tag });
    } catch (e) {
      if (mine === turn.current)
        set((s) => ({
          night: s.for === tag ? s.night : null,
          error: e.message,
          for: tag,
        }));
    }
  }, [id, at, tag]);
  shown.current = refresh;
  useEffect(() => {
    refresh();
    // A committed version never changes, so history is not polled.
    if (at !== undefined) return () => void turn.current++;
    const t = setInterval(() => shown.current(), 4000);
    return () => {
      clearInterval(t);
      turn.current++;
    };
  }, [refresh, at]);
  const fresh = state.for === tag;
  return {
    night: fresh ? state.night : null,
    error: fresh ? state.error : "",
    refresh,
  };
}
/** Loads one address and forgets it when the address changes. */
export function useRemote(path) {
  const [state, set] = useState({ path: "", data: null, error: "" });
  useEffect(() => {
    if (!path) return;
    const c = new AbortController();
    api(path, undefined, c.signal).then(
      (data) => c.signal.aborted || set({ path, data, error: "" }),
      (e) => c.signal.aborted || set({ path, data: null, error: e.message }),
    );
    return () => c.abort();
  }, [path]);
  return state.path === path ? state : { data: null, error: "" };
}
