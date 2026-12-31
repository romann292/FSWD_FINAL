import { createContext, useContext } from "react";
/** Context carries the open campaign to every route below the desk. */
export const Desk = createContext(null);
export const useDesk = () => useContext(Desk);
export const pct = (n) => (100 * n).toFixed(1) + "%";
