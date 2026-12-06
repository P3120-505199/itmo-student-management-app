const BASE_URL = (import.meta.env?.VITE_STUDENT_EVENTS_API_BASE_URL ?? "/api/realtime").replace(/\/+$/, "");

/** Shared browser HTTP client for the student-events-service. Returns Response for CSV/blob support. */
export async function realtimeRequest(path, options = {}) {
    const { method = "GET", query, headers = {}, body, signal } = options;
    const url = new URL(BASE_URL + (path.startsWith("/") ? path : `/${path}`), window.location.origin);
    if (query) {
        for (const [key, value] of Object.entries(query)) {
            if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
        }
    }
    let response;
    try {
        response = await fetch(url, { method, headers: { Accept: "application/json", ...headers }, body, signal, credentials: "include" });
    } catch (error) {
        if (error?.name === "AbortError") throw error;
        throw new Error("Сервис импорта и экспорта недоступен");
    }
    return response;
}

export async function realtimeErrorMessage(response) {
    try { const payload = await response.clone().json(); return payload?.message || `Ошибка сервера (${response.status})`; }
    catch { return `Ошибка сервера (${response.status})`; }
}
