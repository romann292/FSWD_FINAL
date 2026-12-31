import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  HashRouter,
  Link,
  Navigate,
  NavLink,
  Route,
  Routes,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { Provider, useDispatch, useSelector } from "react-redux";
import "bootstrap/dist/css/bootstrap.min.css";
import "./style.css";
import { api, query } from "./api.js";
import { actions, place as placeOf, store, workAt } from "./state.js";
import { useNight, useRemote } from "./hooks.js";
import { Desk } from "./shared.js";
import { Planner } from "./Planner.jsx";
import { Capture } from "./Capture.jsx";
import { Evidence, Publication } from "./Evidence.jsx";
function Login({ enter, expired }) {
  const [name, user] = useState(sessionStorage.last || "director"),
    [password, pass] = useState(""),
    [error, msg] = useState("");
  async function login(e) {
    e.preventDefault();
    try {
      const info = await api("login", { name, password });
      sessionStorage.token = info.token;
      sessionStorage.role = info.role;
      enter(info.role);
    } catch (x) {
      msg(x.message);
    }
  }
  return (
    <main className="container auth">
      <small>OBSERVATION NETWORK</small>
      <h1>Umbra</h1>
      {expired && (
        <p role="status">
          Your session expired. The campaign is unaffected and your unsent work
          is kept. Sign in to return to where you were.
        </p>
      )}
      <form onSubmit={login}>
        <label>
          Console
          <select value={name} onChange={(e) => user(e.target.value)}>
            {["director", "observer", "analyst"].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label>
          Password
          <input
            required
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => pass(e.target.value)}
          />
        </label>
        <button>Sign in</button>
        {error && <p role="alert">{error}</p>}
      </form>
    </main>
  );
}
function Campaign({ role, logout }) {
  const { id } = useParams(),
    [params] = useSearchParams(),
    go = useNavigate(),
    dispatch = useDispatch();
  const at = params.get("at") ?? undefined,
    past = at !== undefined;
  const place = placeOf(role, id);
  const { command } = useSelector(workAt(place));
  const { night, error, refresh } = useNight(id, at);
  // Reload the catalogue once the first decision binds it to the campaign.
  const bound = night ? night.catalogueId + night.modelId : "";
  const sky = useRemote(
    night ? "api/sky?" + query({ campaign: id, v: bound }) : null,
  );
  const [msg, tell] = useState(null),
    [sending, wait] = useState(false);
  useEffect(() => tell(null), [id]);
  const run = useCallback(async (fn) => {
    try {
      tell(null);
      await fn();
    } catch (e) {
      tell({ bad: true, text: e.message });
    }
  }, []);
  async function transmit(c) {
    wait(true);
    tell(null);
    // Stored before sending: a lost reply can be retried with the same key.
    dispatch(actions.command({ at: place, command: c }));
    try {
      const s = await api("api/night/" + id, c);
      dispatch(actions.command({ at: place, command: null }));
      tell({
        text: `Accepted: ${c.action} ${c.station || ""} is version ${s.version}.`,
      });
      await refresh();
      return true;
    } catch (e) {
      if (e.kind === "rejected") {
        dispatch(actions.command({ at: place, command: null }));
        tell({ bad: true, text: "Rejected: " + e.message });
        await refresh();
      }
      return false;
    } finally {
      wait(false);
    }
  }
  const send = (body) =>
    transmit({ ...body, key: crypto.randomUUID(), version: night.version });
  const world = sky.data;
  const tail = past ? "?at=" + at : "";
  return (
    <main className="container py-3">
      <header className="no-print">
        <b>UMBRA / {role}</b>
        <form
          key={id}
          onSubmit={(e) => {
            e.preventDefault();
            go("/c/" + e.target.campaign.value + "/plan");
          }}
        >
          <input
            aria-label="Campaign"
            name="campaign"
            defaultValue={id}
            pattern="[a-z0-9\-]{1,40}"
            title="1 to 40 lowercase letters, digits or hyphens"
            required
          />
          <button>Open</button>
        </form>
        <button onClick={logout}>Sign out</button>
      </header>
      <nav className="no-print" aria-label="Campaign">
        {[
          ["plan", "Plan"],
          ["observe", "Observe"],
          ["evidence", "Reconstruct"],
          ["publication", "Publish"],
        ].map(([p, t]) => (
          <NavLink key={p} to={`/c/${id}/${p}${tail}`}>
            {t}
          </NavLink>
        ))}
      </nav>
      <p className={"status" + (past ? " past" : "")} data-testid="status">
        <b>{id}</b> / {past ? "HISTORICAL VIEW" : "LIVE"} /{" "}
        {night ? `${night.phase} / v${night.version}` : "loading"}{" "}
        {past && <Link to={`/c/${id}/evidence`}>Return to live</Link>}
      </p>
      {command && (
        <div className="panel preview" role="status" data-testid="pending">
          {sending ? "Sending" : "Unconfirmed"}: {command.action}{" "}
          {command.station} {command.kind} {command.start} {command.end} (based
          on v{command.version}).
          {!sending && (
            <>
              {" "}
              The server may already have accepted it. Retrying is safe because
              the same command key is used.{" "}
              <button onClick={() => transmit(command)}>
                Retry same command
              </button>
              <button
                onClick={() =>
                  dispatch(actions.command({ at: place, command: null }))
                }
              >
                Stop tracking
              </button>
            </>
          )}
        </div>
      )}
      {msg && <p role={msg.bad ? "alert" : "status"}>{msg.text}</p>}
      {(error || sky.error) && (
        <p role="alert">
          {error || sky.error}
          {night && ". Showing the last version received."}{" "}
          <button onClick={refresh}>Refresh</button>
        </p>
      )}
      {world && night ? (
        <Desk.Provider
          value={{
            world,
            night,
            role,
            id,
            place,
            past,
            run,
            send,
            busy: sending || !!command,
          }}
        >
          <Routes key={id}>
            <Route path="plan" element={<Planner />} />
            <Route path="observe" element={<Capture />} />
            <Route path="evidence" element={<Evidence />} />
            <Route path="publication" element={<Publication />} />
            <Route path="*" element={<Navigate to="plan" replace />} />
          </Routes>
        </Desk.Provider>
      ) : (
        !error && !sky.error && <p role="status">Reading the sky…</p>
      )}
    </main>
  );
}
function App() {
  const [role, enter] = useState(sessionStorage.role || ""),
    [expired, expire] = useState(false),
    dispatch = useDispatch();
  useEffect(() => {
    const end = () => {
      sessionStorage.last = sessionStorage.role || "";
      delete sessionStorage.token;
      delete sessionStorage.role;
      expire(true);
      enter("");
    };
    window.addEventListener("umbra-expired", end);
    return () => window.removeEventListener("umbra-expired", end);
  }, []);
  const home = useMemo(() => {
    const start = { director: "plan", observer: "observe" }[role];
    return `/c/eclipse/${start || "evidence"}`;
  }, [role]);
  // The address is untouched while signed out, so the destination survives.
  if (!role)
    return (
      <Login
        expired={expired}
        enter={(r) => {
          expire(false);
          enter(r);
        }}
      />
    );
  return (
    <Routes>
      <Route
        path="/c/:id/*"
        element={
          <Campaign
            role={role}
            logout={() => {
              dispatch(actions.clear(role));
              sessionStorage.clear();
              enter("");
            }}
          />
        }
      />
      <Route path="*" element={<Navigate to={home} replace />} />
    </Routes>
  );
}
createRoot(document.getElementById("root")).render(
  <Provider store={store}>
    <HashRouter>
      <App />
    </HashRouter>
  </Provider>,
);
