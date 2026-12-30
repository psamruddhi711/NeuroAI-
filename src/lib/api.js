export const API_URL =
  import.meta.env.VITE_API_BASE_URL || import.meta.env.VITE_API_URL || "http://localhost:8000";

const TOKEN_KEY = "authToken";

export function getAuthToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(token) {
  try {
    if (token) {
      sessionStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

async function apiFetch(path, options = {}) {
  const headers = new Headers(options.headers || {});
  const token = getAuthToken();
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  let res;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...options,
      headers,
      credentials: "include",
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new Error(
      `Cannot reach the AI server at ${API_URL}. Check that the backend is running and allows CORS.`,
      { cause: err }
    );
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    // response was not JSON; handled below
  }

  if (!res.ok) {
    const err = new Error(
      data?.error || data?.detail || `Server returned status ${res.status}.`
    );
    err.status = res.status;
    throw err;
  }

  return data;
}

export async function loginUser({ email, password, role }) {
  const data = await apiFetch("/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, role }),
  });
  if (!data?.success) {
    throw new Error(data?.error || data?.detail || "Login failed.");
  }
  if (data.token) setAuthToken(data.token);
  return data;
}

export async function registerUser({ email, password, patient_id, name }) {
  const data = await apiFetch("/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, patient_id, name }),
  });
  if (!data?.success) {
    throw new Error(data?.error || data?.detail || "Registration failed.");
  }
  return data;
}

export async function logoutUser() {
  try {
    await apiFetch("/logout", { method: "POST" });
  } catch {
    // clear local session regardless of network failure
  } finally {
    setAuthToken(null);
  }
}

export async function createPatient(patient) {
  return apiFetch("/patients", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...patient,
      age: Number(patient.age),
    }),
  });
}

export async function fetchPatients(signal) {
  return apiFetch("/patients", { signal });
}

export async function predict(file, signal) {
  const body = new FormData();
  body.append("file", file);

  const data = await apiFetch("/predict", {
    method: "POST",
    body,
    signal,
  });

  if (!data?.success) {
    throw new Error(data?.error || data?.detail || "Prediction failed.");
  }
  if (!data.predicted_class || !Number.isFinite(Number(data.confidence))) {
    throw new Error("Unexpected response from the AI server (missing class or confidence).");
  }
  return data;
}

export async function saveReport(report) {
  return apiFetch("/save-report", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(report),
  });
}

export async function fetchReports(role, signal) {
  const endpoint = role === "patient" ? "/patient/reports" : "/reports";
  return apiFetch(endpoint, { signal });
}

export async function fetchAnalytics(signal) {
  return apiFetch("/analytics", { signal });
}

// "Reachable" means the server answered at all (any status).
export async function checkServer(signal) {
  try {
    await fetch(API_URL, { signal, credentials: "include" });
    return true;
  } catch {
    return false;
  }
}
