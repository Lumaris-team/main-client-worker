import { getCacheValue, setCacheValue } from "./index.js";
import { logWarn, errMsg } from "../../log.js";

const CALC_HISTORY_KEY = 'calculator_history';
const MAX_HISTORY_SIZE = 30;

export async function getCalculHistory(env?) {
  try {
    const history = await getCacheValue(CALC_HISTORY_KEY);
    return history ? JSON.parse(history) : [];
  } catch (error) {
    logWarn("cache.calc_history.failed", { op: "get", error: errMsg(error) });
    return [];
  }
}

export async function addCalculToHistory(env?, calculation?, result?) {
  try {
    const history = await getCalculHistory();
    
    // Add new calculation to the beginning (most recent first)
    const newEntry = {
      calculation,
      result,
      timestamp: new Date().toISOString()
    };
    
    history.unshift(newEntry);
    
    // Keep only the most recent 30 entries
    if (history.length > MAX_HISTORY_SIZE) {
      history.splice(MAX_HISTORY_SIZE);
    }
    
    await setCacheValue(CALC_HISTORY_KEY, JSON.stringify(history));
    return history;
  } catch (error) {
    logWarn("cache.calc_history.failed", { op: "add", error: errMsg(error) });
    throw error;
  }
}

export async function clearCalculHistory(env?) {
  try {
    await setCacheValue(CALC_HISTORY_KEY, JSON.stringify([]));
    return [];
  } catch (error) {
    logWarn("cache.calc_history.failed", { op: "clear", error: errMsg(error) });
    throw error;
  }
}
