import { configureStore, createSlice } from "@reduxjs/toolkit";
/*
 * Redux holds what several routes coordinate: unsaved work and the command in
 * flight. Server data stays in useNight; form text stays in its component.
 * Everything is keyed by operator and campaign, and survives a reload.
 */
const KEY = "umbra-work";
const load = () => {
  try {
    return JSON.parse(localStorage[KEY]) || {};
  } catch {
    return {};
  }
};
const empty = { sites: null, forms: {}, command: null };
const work = createSlice({
  name: "work",
  initialState: load(),
  reducers: {
    sites: (s, { payload: p }) => {
      s[p.at] = { ...empty, ...s[p.at], sites: p.sites };
    },
    form: (s, { payload: p }) => {
      const w = { ...empty, ...s[p.at] };
      s[p.at] = { ...w, forms: { ...w.forms, [p.station]: p.form } };
    },
    command: (s, { payload: p }) => {
      s[p.at] = { ...empty, ...s[p.at], command: p.command };
    },
    /** Sign-out removes this operator's work and nobody else's. */
    clear: (s, { payload: role }) => {
      for (const k of Object.keys(s)) if (k.startsWith(role + "/")) delete s[k];
    },
  },
});
export const actions = work.actions;
export const store = configureStore({ reducer: { work: work.reducer } });
store.subscribe(() => {
  try {
    localStorage[KEY] = JSON.stringify(store.getState().work);
  } catch {
    /* private mode: work lasts for this page only */
  }
});
export const place = (role, id) => role + "/" + id;
export const workAt = (at) => (s) => s.work[at] || empty;
