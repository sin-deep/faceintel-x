const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:8000";

async function parseResponse(res, fallbackMsg) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || fallbackMsg);
  }
  return data;
}

export async function checkBackendHealth() {
  const res = await fetch(`${API_BASE}/health`);
  return parseResponse(res, "Backend unreachable");
}

export async function enrollDemoUser(payload) {
  const res = await fetch(`${API_BASE}/api/enroll`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseResponse(res, "Enroll failed");
}

export async function verifyUser(payload) {
  const res = await fetch(`${API_BASE}/api/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseResponse(res, "Verify failed");
}

export async function fetchAuditSummary() {
  const res = await fetch(`${API_BASE}/api/audit-summary`);
  return parseResponse(res, "Audit summary load nahi ho saki.");
}

export async function deleteUserBiometrics(userId) {
  const res = await fetch(`${API_BASE}/api/users/${encodeURIComponent(userId)}/biometrics`, {
    method: "DELETE",
  });
  return parseResponse(res, "Delete failed");
}