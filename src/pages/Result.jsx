import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { AlertTriangle, Globe, HeartHandshake } from "lucide-react";
import CredentialSmsStatus from "../components/CredentialSmsStatus";
import { useCase } from "../context/caseContext";
import { saveReport } from "../lib/api";
import { LOW_CONFIDENCE, getClass } from "../lib/classes";
import { DISCLAIMERS, EXPLANATIONS, LANGUAGES } from "../lib/explanations";
import { formatPercent, imageSrc, toRatio } from "../lib/format";
import { downloadReport } from "../lib/report";

function loadFallbackPatient() {
  try {
    const raw = sessionStorage.getItem("neuroai_current_patient") || localStorage.getItem("patient");
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export default function Result() {
  const location = useLocation();
  const navigate = useNavigate();
  const { patient: ctxPatient, scan, result: ctxResult, addRecord, logout } = useCase();

  const result = location.state?.result || ctxResult;
  const preview = location.state?.preview || scan?.preview;
  const patient = ctxPatient || loadFallbackPatient();

  const [remarks, setRemarks] = useState("");
  const [language, setLanguage] = useState("en");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  const predictedKey = String(result?.predicted_class ?? "").toLowerCase();
  const cls = getClass(predictedKey);
  const confidenceRatio = toRatio(result?.confidence);

  // Critical priority only fires when a critical tumor class is predicted at >= 70% confidence.
  const isCritical = Boolean(cls?.tumor && cls?.critical && confidenceRatio >= LOW_CONFIDENCE);
  const isLowConfidence = Boolean(result && (!cls || confidenceRatio < LOW_CONFIDENCE));

  const explanationKey = EXPLANATIONS[predictedKey] ? predictedKey : "notumor";
  const currentExplanation =
    EXPLANATIONS[explanationKey]?.[language] || EXPLANATIONS[explanationKey].en;
  const currentDisclaimer = DISCLAIMERS[language] || DISCLAIMERS.en;

  const displayGradCam = imageSrc(result?.gradcam_image);
  const displayPreview = imageSrc(preview);

  const handleSaveReport = async () => {
    setSaveError("");
    if (!result?.predicted_class) {
      setSaveError("No prediction result available to save.");
      return;
    }
    if (!patient?.patient_id) {
      setSaveError("No registered patient_id linked. Please register a patient before saving.");
      return;
    }

    setSaving(true);
    try {
      await saveReport({
        patient_id: patient.patient_id,
        predicted_class: predictedKey,
        confidence: confidenceRatio,
        remarks,
      });

      addRecord({
        patient,
        diagnosis: predictedKey,
        confidence: confidenceRatio,
        remarks,
      });

      alert("Report saved to database successfully!");
      navigate("/reports");
    } catch (err) {
      if (err.status === 401) {
        logout();
        navigate("/login");
        return;
      }
      setSaveError(err.message || "Failed to save report.");
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadPDF = async () => {
    await downloadReport({
      patientName: patient.patientName,
      age: patient.age,
      gender: patient.gender,
      doctorName: patient.doctorName,
      diagnosis: result?.predicted_class,
      confidence: result?.confidence,
      remarks,
      images: [
        displayPreview ? { label: "Original MRI", src: displayPreview } : null,
        displayGradCam ? { label: "Grad-CAM Heatmap", src: displayGradCam } : null,
      ].filter(Boolean),
    });
  };

  if (!result) {
    return (
      <div className="min-h-screen bg-slate-100 p-8">
        <div className="max-w-3xl mx-auto bg-white rounded-3xl shadow p-10 text-center">
          <h1 className="text-3xl font-bold text-gray-800 mb-3">No MRI Analysis Result</h1>
          <p className="text-gray-500 mb-6">
            Upload and analyze an MRI scan first to view predictions and Grad-CAM heatmaps.
          </p>
          <button
            onClick={() => navigate("/upload")}
            className="bg-blue-600 hover:bg-blue-700 text-white px-6 py-3 rounded-xl font-semibold"
          >
            Go to MRI Upload
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 p-8">
      <div className="max-w-7xl mx-auto">
        <h1 className="text-4xl font-bold mb-8">MRI Analysis Report</h1>

        {isCritical && (
          <div className="bg-red-100 border-l-4 border-red-600 text-red-800 p-4 mb-8 rounded-2xl shadow flex items-start gap-3">
            <AlertTriangle className="text-red-600 w-6 h-6 flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-base">CRITICAL PRIORITY ALERT</p>
              <p className="text-sm mt-0.5">
                High-confidence {cls?.label} signature detected ({formatPercent(confidenceRatio)}).
                Immediate neurosurgical consultation recommended to reduce treatment delay.
              </p>
            </div>
          </div>
        )}

        {isLowConfidence && (
          <div className="bg-amber-100 border-l-4 border-amber-600 text-amber-900 p-4 mb-8 rounded-2xl shadow flex items-start gap-3">
            <AlertTriangle className="text-amber-600 w-6 h-6 flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-base">LOW CONFIDENCE / INCONCLUSIVE RESULT</p>
              <p className="text-sm mt-0.5">
                Model confidence ({formatPercent(confidenceRatio)}) is below the{" "}
                {formatPercent(LOW_CONFIDENCE, 0)} clinical review threshold. Specialist review is required.
              </p>
            </div>
          </div>
        )}

        {saveError && (
          <div className="mb-6 rounded-2xl bg-red-50 border border-red-200 px-5 py-3 text-sm text-red-700">
            {saveError}
          </div>
        )}

        <div className="grid md:grid-cols-2 gap-8">
          <div className="bg-white rounded-3xl shadow p-8">
            <h2 className="text-2xl font-semibold mb-5">Patient Information</h2>
            <p><strong>Patient ID:</strong> {patient.patient_id || "N/A"}</p>
            <p><strong>Name:</strong> {patient.patientName || "N/A"}</p>
            <p><strong>Age:</strong> {patient.age ?? "N/A"}</p>
            <p><strong>Gender:</strong> {patient.gender || "N/A"}</p>
            <p><strong>Doctor:</strong> {patient.doctorName || "N/A"}</p>
            {patient.portal_email && (
              <p><strong>Portal Email:</strong> {patient.portal_email}</p>
            )}
            {patient.temporary_password && (
              <p><strong>Temp Password:</strong> {patient.temporary_password}</p>
            )}
            <CredentialSmsStatus patient={patient} />
          </div>

          <div className="bg-white rounded-3xl shadow p-8">
            <h2 className="text-2xl font-semibold mb-5">AI Prediction</h2>
            <h1
              className={`text-6xl font-bold ${
                predictedKey === "notumor" ? "text-green-600" : "text-red-600"
              } uppercase`}
            >
              {cls ? cls.label : result?.predicted_class || "N/A"}
            </h1>
            <p className="mt-4 text-xl">
              Confidence: {formatPercent(result?.confidence ?? 0)}
            </p>
          </div>
        </div>

        <div className="bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200 rounded-3xl shadow p-8 mt-8">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-4">
            <div className="flex items-center gap-3">
              <div className="bg-blue-600 p-3 rounded-2xl text-white">
                <HeartHandshake size={24} />
              </div>
              <div>
                <h2 className="text-2xl font-semibold text-blue-900">
                  Patient-Friendly Explained Summary
                </h2>
                <p className="text-sm text-blue-700">
                  Simplified language designed for patients and family members to reduce anxiety.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 bg-white px-4 py-2 rounded-xl shadow-sm border border-blue-100">
              <Globe size={18} className="text-blue-600" />
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="bg-transparent font-medium text-blue-900 outline-none cursor-pointer"
              >
                {LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="bg-white/80 backdrop-blur rounded-2xl p-6 border border-blue-100 mt-4">
            <p className="text-gray-800 text-lg leading-relaxed font-medium">
              &ldquo;{currentExplanation}&rdquo;
            </p>
            <p className="mt-3 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
              {currentDisclaimer}
            </p>
          </div>
        </div>

        <div className="grid md:grid-cols-2 gap-8 mt-8">
          <div className="bg-white rounded-3xl shadow p-6">
            <h2 className="text-xl font-semibold mb-4">Original MRI</h2>
            {displayPreview ? (
              <img
                src={displayPreview}
                alt="MRI"
                className="rounded-xl w-full object-contain h-80 bg-black"
              />
            ) : (
              <div className="rounded-xl w-full h-80 bg-slate-900 text-slate-400 flex items-center justify-center">
                No MRI preview available
              </div>
            )}
          </div>

          <div className="bg-white rounded-3xl shadow p-6">
            <h2 className="text-xl font-semibold mb-4">Grad-CAM Heatmap</h2>
            {displayGradCam || displayPreview ? (
              <img
                src={displayGradCam || displayPreview}
                alt="Grad-CAM Heatmap"
                className="rounded-xl w-full object-contain h-80 bg-black"
              />
            ) : (
              <div className="rounded-xl w-full h-80 bg-slate-900 text-slate-400 flex items-center justify-center">
                Grad-CAM heatmap unavailable
              </div>
            )}
          </div>
        </div>

        <div className="bg-white rounded-3xl shadow p-8 mt-8">
          <h2 className="text-2xl font-semibold mb-4">Doctor Remarks</h2>
          <textarea
            rows="5"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="Enter clinical observations..."
            className="w-full border rounded-xl p-4 outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div className="flex gap-4 mt-8">
          <button
            onClick={handleSaveReport}
            disabled={saving}
            className="bg-blue-600 hover:bg-blue-700 transition-colors text-white px-8 py-4 rounded-xl font-semibold shadow"
          >
            {saving ? "Saving..." : "Save Report"}
          </button>

          <button
            onClick={handleDownloadPDF}
            className="bg-green-600 hover:bg-green-700 transition-colors text-white px-8 py-4 rounded-xl font-semibold shadow"
          >
            Download PDF
          </button>
        </div>
      </div>
    </div>
  );
}
