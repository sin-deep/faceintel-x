import React, { useEffect, useRef, useState } from "react";
import "./App.css";
import {
  checkBackendHealth,
  enrollDemoUser,
  verifyUser,
  fetchAuditSummary,
  deleteUserBiometrics,
} from "./api";

const FAUNA_PROFILES = [
  {
    species: "Peregrine Falcon",
    metricName: "Edge & Sharpness Acuity",
    referenceScore: 0.96,
    useCase: "Benchmark for crisp facial contour & focus clarity.",
  },
  {
    species: "Snow Leopard",
    metricName: "Low-Light Contrast Stability",
    referenceScore: 0.89,
    useCase: "Benchmark for dim or uneven indoor/outdoor lighting.",
  },
  {
    species: "Octopus",
    metricName: "Adaptive Feature Balance",
    referenceScore: 0.92,
    useCase: "Benchmark for multi-signal feature stability & selective masking.",
  },
];

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (!normA || !normB) return 0;
  return Number((dot / (Math.sqrt(normA) * Math.sqrt(normB))).toFixed(4));
}

async function detectFaceBox(imgElement) {
  if (typeof window !== "undefined" && "FaceDetector" in window) {
    try {
      const detector = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 1 });
      const faces = await detector.detect(imgElement);
      if (faces && faces.length > 0) {
        const box = faces[0].boundingBox;
        const iw = imgElement.naturalWidth || imgElement.width || 1;
        const ih = imgElement.naturalHeight || imgElement.height || 1;
        return {
          detected: true,
          leftPct: Math.max(5, Math.min(60, (box.x / iw) * 100)),
          topPct: Math.max(8, Math.min(55, (box.y / ih) * 100)),
          widthPct: Math.max(22, Math.min(75, (box.width / iw) * 100)),
          heightPct: Math.max(24, Math.min(75, (box.height / ih) * 100)),
        };
      }
    } catch {
      // Fallback below
    }
  }
  return {
    detected: false,
    leftPct: 24,
    topPct: 16,
    widthPct: 52,
    heightPct: 66,
  };
}

function extractVisualTelemetryFromDataUrl(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = async () => {
      const canvas = document.createElement("canvas");
      const maxSide = 256;
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));

      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);

      const gray = new Float32Array(width * height);
      let lumSum = 0;

      for (let i = 0, p = 0; i < data.length; i += 4, p++) {
        const g = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        gray[p] = g;
        lumSum += g;
      }

      const avgLum = lumSum / (width * height);
      const lighting = Number(Math.max(0, Math.min(1, 1 - Math.abs(avgLum - 128) / 128)).toFixed(2));

      let edgeSum = 0;
      let count = 0;
      const bins = new Float32Array(8);

      for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
          const idx = y * width + x;
          const lap = Math.abs(
            -4 * gray[idx] +
              gray[idx - 1] +
              gray[idx + 1] +
              gray[idx - width] +
              gray[idx + width]
          );
          edgeSum += lap;
          count++;
          const bIdx = Math.min(7, Math.floor((gray[idx] / 256) * 8));
          bins[bIdx] += 1;
        }
      }

      const meanEdge = count > 0 ? edgeSum / count : 0;
      const sharpness = Number(Math.max(0, Math.min(1, meanEdge / 28)).toFixed(2));

      const rawVec = Array.from(bins, (b, i) =>
        (count > 0 ? b / count : 0) + (i % 2 === 0 ? 0.05 : -0.05)
      );
      rawVec[0] += meanEdge / 100;
      const norm = Math.sqrt(rawVec.reduce((acc, v) => acc + v * v, 0)) || 1;
      const embedding = rawVec.map((v) => Number((v / norm).toFixed(4)));

      const faceBox = await detectFaceBox(img);

      resolve({
        sharpness,
        lighting,
        embedding,
        faceBox,
      });
    };
    img.onerror = () => reject(new Error("Image load nahi ho saki."));
    img.src = dataUrl;
  });
}

export default function App() {
  // Sign-in modal
  const [authUser, setAuthUser] = useState(null);
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginId, setLoginId] = useState("");
  const [loginPass, setLoginPass] = useState("");

  // Stage navigation
  const [stage, setStage] = useState("identity");
  const [enrolledDone, setEnrolledDone] = useState(false);

  // Identity & Consent
  const [userId, setUserId] = useState("stu_101");
  const [fullName, setFullName] = useState("Deepika Shaw");
  const [email, setEmail] = useState("deepika@example.edu");
  const [city, setCity] = useState("Kolkata");
  const [eventEligible, setEventEligible] = useState(true);
  const [consentBiometric, setConsentBiometric] = useState(true);
  const [consentResearch, setConsentResearch] = useState(true);

  // Camera + Scan + Embeddings
  const videoRef = useRef(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [photoPreview, setPhotoPreview] = useState("");
  const [photoLabel, setPhotoLabel] = useState("");
  const [scanning, setScanning] = useState(false);
  const [livenessOk, setLivenessOk] = useState(true);
  const [sharpness, setSharpness] = useState(0.82);
  const [lighting, setLighting] = useState(0.78);
  const [embedding, setEmbedding] = useState([0.12, -0.45, 0.88, 0.31, -0.19, 0.64, 0.05, -0.27]);
  const [enrolledEmbedding, setEnrolledEmbedding] = useState(null);
  const [faceBox, setFaceBox] = useState({
    detected: false,
    leftPct: 24,
    topPct: 16,
    widthPct: 52,
    heightPct: 66,
  });

  // Selective Disclosure + Result + Audit
  const [approvedClaims, setApprovedClaims] = useState(["event_eligible"]);
  const [result, setResult] = useState(null);
  const [rawOpen, setRawOpen] = useState(false);
  const [auditSummary, setAuditSummary] = useState(null);
  const [activityLog, setActivityLog] = useState([]);
  const [backendOk, setBackendOk] = useState(false);
  const [msg, setMsg] = useState("");

  const liveCosine = enrolledEmbedding ? cosineSimilarity(enrolledEmbedding, embedding) : null;

  useEffect(() => {
    checkBackendHealth()
      .then(() => setBackendOk(true))
      .catch(() => setBackendOk(false));
    fetchAuditSummary()
      .then(setAuditSummary)
      .catch(() => {});
    return () => {
      stopCameraStream();
    };
  }, []);

  const stopCameraStream = () => {
    const stream = videoRef.current?.srcObject;
    if (stream && typeof stream.getTracks === "function") {
      stream.getTracks().forEach((t) => t.stop());
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  const startCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user" },
        audio: false,
      });
      setPhotoPreview("");
      setCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      }, 60);
      setMsg("Live camera active. Frame your face inside the reticle and click Capture Frame.");
    } catch {
      setMsg("Camera permission nahi mili ya device par camera available nahi hai—photo file upload use karein.");
    }
  };

  const processDataUrl = async (dataUrl, label) => {
    setScanning(true);
    setMsg(`Analyzing "${label}" for quality, face framing & feature vector...`);
    try {
      const info = await extractVisualTelemetryFromDataUrl(dataUrl);
      setTimeout(() => {
        setPhotoPreview(dataUrl);
        setPhotoLabel(label);
        setSharpness(info.sharpness);
        setLighting(info.lighting);
        setEmbedding(info.embedding);
        setFaceBox(info.faceBox);
        setScanning(false);
        setMsg(
          `Scan ready ("${label}") — Sharpness: ${info.sharpness}, Lighting: ${info.lighting}, Face Lock: ${
            info.faceBox.detected ? "Detected" : "Guided Frame"
          }.`
        );
      }, 850);
    } catch (err) {
      setScanning(false);
      setMsg(err.message);
    }
  };

  const captureFromCamera = async () => {
    const vid = videoRef.current;
    if (!vid || !vid.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = vid.videoWidth;
    canvas.height = vid.videoHeight;
    canvas.getContext("2d").drawImage(vid, 0, 0);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
    stopCameraStream();
    await processDataUrl(dataUrl, "webcam_capture.jpg");
  };

  const handleFilePick = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    stopCameraStream();
    const reader = new FileReader();
    reader.onload = () => processDataUrl(reader.result, file.name);
    reader.readAsDataURL(file);
  };

  const pushActivity = (type, detail) => {
    const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    setActivityLog((prev) => [{ time, type, detail }, ...prev.slice(0, 7)]);
  };

  const refreshAudit = async () => {
    try {
      const summary = await fetchAuditSummary();
      setAuditSummary(summary);
      setBackendOk(true);
    } catch (err) {
      setMsg(err.message);
    }
  };

  const handleEnroll = async () => {
    try {
      await enrollDemoUser({
        user_id: userId,
        full_name: fullName,
        email,
        city,
        event_eligible: eventEligible,
        consent_biometric: consentBiometric,
        consent_research: consentResearch,
        embedding,
      });
      setEnrolledEmbedding([...embedding]);
      setEnrolledDone(true);
      pushActivity("ENROLL", `${userId} (${fullName}) enrolled with consent`);
      setMsg(`Identity enrolled for ${fullName} (${userId}). Template locked for comparison.`);
      await refreshAudit();
    } catch (err) {
      setMsg(err.message);
    }
  };

  const handleVerify = async () => {
    if (!livenessOk) {
      setMsg("Liveness check off hai: anti-spoof guard ne verification rok diya.");
      return;
    }
    setScanning(true);
    try {
      const data = await verifyUser({
        user_id: userId,
        probe_embedding: embedding,
        sharpness_score: Number(sharpness),
        lighting_score: Number(lighting),
        requested_claims: ["event_eligible", "city"],
        user_approved_claims: approvedClaims,
      });
      setTimeout(async () => {
        setResult(data);
        setScanning(false);
        setStage("verdict");
        pushActivity("VERIFY", `${userId} -> ${data.decision} (conf ${data.calibrated_confidence})`);
        setMsg(`Verification complete: ${data.decision}`);
        await refreshAudit();
      }, 750);
    } catch (err) {
      setScanning(false);
      setMsg(err.message);
    }
  };

  const handleDeleteBiometrics = async () => {
    try {
      const res = await deleteUserBiometrics(userId);
      setEnrolledEmbedding(null);
      setEnrolledDone(false);
      pushActivity("DELETE_BIOMETRICS", `Template wiped & consent revoked for ${userId}`);
      setMsg(res.message);
      await refreshAudit();
    } catch (err) {
      setMsg(err.message);
    }
  };

  const toggleClaim = (claim) => {
    setApprovedClaims((prev) =>
      prev.includes(claim) ? prev.filter((c) => c !== claim) : [...prev, claim]
    );
  };

  const handleLogin = (e) => {
    e.preventDefault();
    const id = loginId.trim() || userId || "user_01";
    setAuthUser(id);
    setUserId(id);
    setLoginPass("");
    setLoginOpen(false);
    pushActivity("SESSION", `Signed in as ${id}`);
    setMsg(`Signed in as ${id}.`);
  };

  const badgeCls =
    result?.decision === "MATCH"
      ? "b-match"
      : result?.decision === "INCONCLUSIVE"
      ? "b-inc"
      : "b-no";

  return (
    <div className="fx-shell">
      {/* Top Bar */}
      <header className="fx-header">
        <div className="fx-brand">
          <div className="fx-mark">FX</div>
          <div>
            <p className="fx-title">FACEINTEL X</p>
            <p className="fx-subtitle">Quality-Aware Identity, Selective Disclosure &amp; Bio-Telemetry</p>
          </div>
        </div>

        <div className="fx-header-right">
          <span className="fx-chip">
            <span
              className="fx-led"
              style={{
                background: backendOk ? "#10b981" : "#f59e0b",
                boxShadow: backendOk ? "0 0 8px #10b981" : "0 0 8px #f59e0b",
              }}
            />
            {backendOk ? "Backend Connected" : "Backend Offline"}
          </span>

          {authUser ? (
            <>
              <span className="fx-chip">
                Signed in: <strong>{authUser}</strong>
              </span>
              <button className="btn-ghost" onClick={() => setAuthUser(null)}>
                Sign Out
              </button>
            </>
          ) : (
            <button className="btn-cyan" onClick={() => setLoginOpen(true)}>
              Sign In / Login
            </button>
          )}
        </div>
      </header>

      {/* 4-Stage Interactive Flow Bar */}
      <div className="fx-pipeline">
        <button
          className={`fx-step-btn ${stage === "identity" ? "active" : ""} ${enrolledDone ? "done" : ""}`}
          onClick={() => setStage("identity")}
        >
          <span className="fx-step-num">STAGE 01</span>
          <span className="fx-step-label">Identity &amp; Consent</span>
        </button>

        <button
          className={`fx-step-btn ${stage === "scan" ? "active" : ""}`}
          onClick={() => setStage("scan")}
        >
          <span className="fx-step-num">STAGE 02</span>
          <span className="fx-step-label">Camera / Scan &amp; Claims</span>
        </button>

        <button
          className={`fx-step-btn ${stage === "verdict" ? "active" : ""} ${result ? "done" : ""}`}
          onClick={() => setStage("verdict")}
        >
          <span className="fx-step-num">STAGE 03</span>
          <span className="fx-step-label">Verdict &amp; Fauna Acuity</span>
        </button>

        <button
          className={`fx-step-btn ${stage === "audit" ? "active" : ""}`}
          onClick={() => setStage("audit")}
        >
          <span className="fx-step-num">STAGE 04</span>
          <span className="fx-step-label">Audit Log &amp; Erasure</span>
        </button>
      </div>

      {msg && <div className="fx-alert">{msg}</div>}

      {/* STAGE 01: IDENTITY DETAILS & CONSENT */}
      {stage === "identity" && (
        <div className="fx-grid-2">
          <div className="fx-panel">
            <div className="fx-panel-head">
              <h2>Identity Profile &amp; Consent</h2>
              <span className="fx-chip">{enrolledDone ? "Enrolled" : "Draft"}</span>
            </div>

            <div className="fx-form-grid">
              <div>
                <label className="fx-label">User ID</label>
                <input value={userId} onChange={(e) => setUserId(e.target.value)} />
              </div>
              <div>
                <label className="fx-label">Full Name</label>
                <input value={fullName} onChange={(e) => setFullName(e.target.value)} />
              </div>
              <div>
                <label className="fx-label">Email</label>
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
              <div>
                <label className="fx-label">City</label>
                <input value={city} onChange={(e) => setCity(e.target.value)} />
              </div>
            </div>

            <div style={{ marginTop: "0.9rem", display: "flex", flexDirection: "column", gap: "0.45rem", fontSize: "0.86rem" }}>
              <label>
                <input
                  type="checkbox"
                  checked={eventEligible}
                  onChange={(e) => setEventEligible(e.target.checked)}
                />{" "}
                Event / Portal Eligibility Flag
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={consentBiometric}
                  onChange={(e) => setConsentBiometric(e.target.checked)}
                />{" "}
                Explicit Biometric Consent
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={consentResearch}
                  onChange={(e) => setConsentResearch(e.target.checked)}
                />{" "}
                Quality &amp; Fairness Audit Consent
              </label>
            </div>

            <div style={{ marginTop: "1.1rem", display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
              <button className="btn-cyan" onClick={handleEnroll}>
                Save &amp; Enroll Identity
              </button>
              <button
                className="btn-ghost"
                onClick={() => {
                  stopCameraStream();
                  setStage("scan");
                }}
              >
                Next: Camera &amp; Scan →
              </button>
            </div>
          </div>

          <div className="fx-panel">
            <div className="fx-panel-head">
              <h2>Privacy Boundary Preview</h2>
              <span className="fx-chip">Selective Disclosure</span>
            </div>
            <p style={{ color: "var(--text-muted)", fontSize: "0.86rem", marginTop: 0 }}>
              Full profile fields stay protected by default; only claims you approve in Stage 02 are released
              during verification.
            </p>
            <div className="fx-claim-row">
              <span>Protected Base Fields (<code>full_name</code>, <code>email</code>)</span>
              <span className="fx-chip">Hidden by Policy</span>
            </div>
            <div className="fx-claim-row">
              <span><code>event_eligible</code> ({String(eventEligible)})</span>
              <span className="fx-chip">
                {approvedClaims.includes("event_eligible") ? "Approved to Share" : "Withheld"}
              </span>
            </div>
            <div className="fx-claim-row">
              <span><code>city</code> ({city})</span>
              <span className="fx-chip">
                {approvedClaims.includes("city") ? "Approved to Share" : "Withheld"}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* STAGE 02: LIVE CAMERA / SCAN & SELECTIVE DISCLOSURE */}
      {stage === "scan" && (
        <div className="fx-grid-2">
          <div className="fx-panel">
            <div className="fx-panel-head">
              <h2>Biometric Capture &amp; Scan</h2>
              <span className="fx-chip">{scanning ? "SCANNING" : photoLabel || "IDLE"}</span>
            </div>

            <div className="fx-viewport">
              {cameraActive ? (
                <video ref={videoRef} autoPlay playsInline muted />
              ) : photoPreview ? (
                <img src={photoPreview} alt="Capture preview" />
              ) : (
                <span style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>
                  Use Live Camera or Upload Photo to begin scan
                </span>
              )}

              <div
                className="fx-face-box"
                style={{
                  left: `${faceBox.leftPct}%`,
                  top: `${faceBox.topPct}%`,
                  width: `${faceBox.widthPct}%`,
                  height: `${faceBox.heightPct}%`,
                }}
              >
                <span className="fx-face-tag">
                  {faceBox.detected ? "FACE DETECTED" : "SUBJECT ROI"}
                </span>
              </div>

              {scanning && <div className="fx-scan-beam" />}
            </div>

            <div style={{ display: "flex", gap: "0.55rem", flexWrap: "wrap", marginBottom: "0.85rem" }}>
              {!cameraActive ? (
                <button className="btn-ghost" onClick={startCamera}>
                  Open Live Camera
                </button>
              ) : (
                <>
                  <button className="btn-cyan" onClick={captureFromCamera}>
                    Capture Frame
                  </button>
                  <button className="btn-ghost" onClick={stopCameraStream}>
                    Stop Camera
                  </button>
                </>
              )}

              <label className="btn-ghost" style={{ display: "inline-block" }}>
                Upload Photo
                <input type="file" accept="image/*" onChange={handleFilePick} style={{ display: "none" }} />
              </label>
            </div>

            <div style={{ marginBottom: "0.75rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.82rem" }}>
                <span>Optical Sharpness</span>
                <strong>{sharpness}</strong>
              </div>
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={sharpness}
                onChange={(e) => setSharpness(e.target.value)}
                style={{ width: "100%" }}
              />
              <div className="fx-bar">
                <span style={{ width: `${Number(sharpness) * 100}%` }} />
              </div>
            </div>

            <div style={{ marginBottom: "0.8rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.82rem" }}>
                <span>Lighting Balance</span>
                <strong>{lighting}</strong>
              </div>
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={lighting}
                onChange={(e) => setLighting(e.target.value)}
                style={{ width: "100%" }}
              />
              <div className="fx-bar">
                <span style={{ width: `${Number(lighting) * 100}%` }} />
              </div>
            </div>

            <label style={{ display: "block", fontSize: "0.85rem", marginBottom: "0.85rem" }}>
              <input
                type="checkbox"
                checked={livenessOk}
                onChange={(e) => setLivenessOk(e.target.checked)}
              />{" "}
              Liveness Check Confirmed (Genuine subject, no screen replay)
            </label>

            <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
              <button className="btn-ghost" onClick={handleEnroll}>
                Enroll Current Template
              </button>
              <button className="btn-cyan" onClick={handleVerify}>
                Run Q-SAFE Verification →
              </button>
            </div>
          </div>

          <div className="fx-panel">
            <div className="fx-panel-head">
              <h2>Selective Disclosure &amp; Vector Match</h2>
              <span className="fx-chip">
                {liveCosine !== null ? `Probe vs Enrolled: ${liveCosine}` : "Enroll to compare"}
              </span>
            </div>

            <p style={{ color: "var(--text-muted)", fontSize: "0.85rem", marginTop: 0 }}>
              Choose only the claims the verifier is allowed to receive:
            </p>

            <label className="fx-claim-row" style={{ cursor: "pointer" }}>
              <span>
                <input
                  type="checkbox"
                  checked={approvedClaims.includes("event_eligible")}
                  onChange={() => toggleClaim("event_eligible")}
                />{" "}
                Share <strong>Event Eligibility</strong>
              </span>
              <span className="fx-chip">
                {approvedClaims.includes("event_eligible") ? "ALLOWED" : "MASKED"}
              </span>
            </label>

            <label className="fx-claim-row" style={{ cursor: "pointer" }}>
              <span>
                <input
                  type="checkbox"
                  checked={approvedClaims.includes("city")}
                  onChange={() => toggleClaim("city")}
                />{" "}
                Share <strong>City</strong>
              </span>
              <span className="fx-chip">
                {approvedClaims.includes("city") ? "ALLOWED" : "MASKED"}
              </span>
            </label>

            <div style={{ marginTop: "1rem", padding: "0.8rem", borderRadius: 12, background: "rgba(9,14,28,0.65)", border: "1px solid var(--line-soft)" }}>
              <div style={{ fontSize: "0.78rem", color: "var(--text-muted)", marginBottom: "0.35rem" }}>
                Active Feature Vector (8-D Normalized)
              </div>
              <code style={{ fontSize: "0.76rem", color: "#a5f3fc", wordBreak: "break-all" }}>
                [{embedding.join(", ")}]
              </code>
            </div>
          </div>
        </div>
      )}

      {/* STAGE 03: VERDICT + FAUNA OPTICAL BENCHMARKS */}
      {stage === "verdict" && (
        <div>
          <div className="fx-panel" style={{ marginBottom: "1.15rem" }}>
            <div className="fx-panel-head">
              <h2>Q-SAFE Verification Verdict</h2>
              {result ? (
                <span className={`fx-badge ${badgeCls}`}>{result.decision}</span>
              ) : (
                <span className="fx-chip">Pending Run</span>
              )}
            </div>

            {!result ? (
              <p style={{ color: "var(--text-muted)", fontSize: "0.86rem", margin: 0 }}>
                Stage 02 mein photo scan karke <strong>Run Q-SAFE Verification</strong> chalayein.
              </p>
            ) : (
              <div>
                <div className="fx-grid-3" style={{ marginBottom: "0.85rem" }}>
                  <div className="fx-claim-row" style={{ margin: 0 }}>
                    <span>Similarity</span>
                    <strong>{result.similarity_score}</strong>
                  </div>
                  <div className="fx-claim-row" style={{ margin: 0 }}>
                    <span>Confidence</span>
                    <strong>{result.calibrated_confidence}</strong>
                  </div>
                  <div className="fx-claim-row" style={{ margin: 0 }}>
                    <span>Hidden Fields</span>
                    <strong>{result.hidden_fields_count}</strong>
                  </div>
                </div>

                <div style={{ fontSize: "0.86rem", marginBottom: "0.65rem" }}>
                  <strong>Disclosed Profile:</strong> <code>{JSON.stringify(result.disclosed_profile)}</code>
                </div>

                <ul style={{ margin: "0 0 0.75rem", paddingLeft: "1.1rem", fontSize: "0.84rem", color: "#cbd5e1" }}>
                  {result.reasons?.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>

                <button className="btn-ghost" onClick={() => setRawOpen((v) => !v)}>
                  {rawOpen ? "Hide Raw JSON" : "Show Raw JSON"}
                </button>
                {rawOpen && <pre className="fx-json">{JSON.stringify(result, null, 2)}</pre>}
              </div>
            )}
          </div>

          <div className="fx-panel">
            <div className="fx-panel-head">
              <h2>Fauna Optical &amp; Stability Benchmarks</h2>
              <span className="fx-chip">
                Your Scan: Sharpness {sharpness} · Lighting {lighting}
              </span>
            </div>

            <div className="fx-grid-3">
              {FAUNA_PROFILES.map((fp, i) => {
                const userVal = i === 1 ? Number(lighting) : Number(sharpness);
                const pct = Math.min(100, Math.round((userVal / fp.referenceScore) * 100));
                return (
                  <div className="fx-panel" key={fp.species} style={{ padding: "0.95rem" }}>
                    <div className="fx-panel-head" style={{ marginBottom: "0.4rem" }}>
                      <h3>{fp.species}</h3>
                      <span className="fx-chip">Ref {fp.referenceScore}</span>
                    </div>
                    <div style={{ fontSize: "0.78rem", color: "#67e8f9", marginBottom: "0.35rem" }}>
                      {fp.metricName}
                    </div>
                    <p style={{ fontSize: "0.82rem", color: "var(--text-muted)", margin: "0 0 0.6rem" }}>
                      {fp.useCase}
                    </p>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.75rem" }}>
                      <span>Scan Alignment</span>
                      <strong>{pct}%</strong>
                    </div>
                    <div className="fx-bar">
                      <span style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* STAGE 04: AUDIT LOG & RIGHT-TO-ERASE */}
      {stage === "audit" && (
        <div className="fx-grid-2">
          <div className="fx-panel">
            <div className="fx-panel-head">
              <h2>Audit Summary &amp; Consent Erasure</h2>
              <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                <button className="btn-ghost" onClick={refreshAudit}>
                  Refresh
                </button>
                <button className="btn-rose" onClick={handleDeleteBiometrics}>
                  Delete Biometrics
                </button>
              </div>
            </div>

            <div className="fx-grid-3">
              <div className="fx-claim-row" style={{ flexDirection: "column", alignItems: "flex-start" }}>
                <span className="fx-label">Enrolled</span>
                <strong style={{ fontSize: "1.25rem" }}>
                  {auditSummary ? auditSummary.enrolled_users : "—"}
                </strong>
              </div>
              <div className="fx-claim-row" style={{ flexDirection: "column", alignItems: "flex-start" }}>
                <span className="fx-label">Verifications</span>
                <strong style={{ fontSize: "1.25rem" }}>
                  {auditSummary ? auditSummary.total_verifications : "—"}
                </strong>
              </div>
              <div className="fx-claim-row" style={{ flexDirection: "column", alignItems: "flex-start" }}>
                <span className="fx-label">Matches / Abstain</span>
                <strong style={{ fontSize: "1.25rem" }}>
                  {auditSummary
                    ? `${auditSummary.matches} / ${auditSummary.inconclusive_abstentions}`
                    : "—"}
                </strong>
              </div>
            </div>
          </div>

          <div className="fx-panel">
            <div className="fx-panel-head">
              <h2>Session Activity Feed</h2>
              <span className="fx-chip">{activityLog.length} events</span>
            </div>

            {activityLog.length === 0 ? (
              <p style={{ color: "var(--text-muted)", fontSize: "0.84rem", margin: 0 }}>
                Is session mein abhi koi naya action log nahi hua hai.
              </p>
            ) : (
              activityLog.map((ev, idx) => (
                <div className="fx-claim-row" key={idx}>
                  <span>
                    <strong style={{ color: "#67e8f9" }}>{ev.type}</strong> — {ev.detail}
                  </span>
                  <span style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>{ev.time}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* SIGN IN MODAL */}
      {loginOpen && (
        <div className="fx-backdrop" onClick={() => setLoginOpen(false)}>
          <div className="fx-modal" onClick={(e) => e.stopPropagation()}>
            <h2 style={{ marginTop: 0 }}>Sign In to FACEINTEL X</h2>
            <p style={{ color: "var(--text-muted)", fontSize: "0.84rem" }}>
              Set your active session ID for identity enrollment and verification.
            </p>
            <form onSubmit={handleLogin}>
              <div style={{ marginBottom: "0.75rem" }}>
                <label className="fx-label">User / Operator ID</label>
                <input
                  value={loginId}
                  onChange={(e) => setLoginId(e.target.value)}
                  placeholder="stu_101"
                />
              </div>
              <div style={{ marginBottom: "1rem" }}>
                <label className="fx-label">Access Key</label>
                <input
                  type="password"
                  value={loginPass}
                  onChange={(e) => setLoginPass(e.target.value)}
                  placeholder="••••••••"
                />
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.55rem" }}>
                <button type="button" className="btn-ghost" onClick={() => setLoginOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-cyan">
                  Sign In
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}