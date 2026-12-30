import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useCase } from "../context/caseContext";
import { fetchPatients, fetchReports } from "../lib/api";
import { getClass } from "../lib/classes";
import { DISCLAIMERS, EXPLANATIONS, LANGUAGES } from "../lib/explanations";
import { formatDate, formatPercent } from "../lib/format";
import { downloadReport } from "../lib/report";

export default function Reports() {
  const navigate = useNavigate();
  const { role: ctxRole, logout } = useCase();
  const role = ctxRole || localStorage.getItem("userRole") || "patient";

  const [reports, setReports] = useState([]);
  const [patientsById, setPatientsById] = useState({});
  const [selected, setSelected] = useState(null);
  const [language, setLanguage] = useState("en");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      setLoading(true);
      setError("");
      try {
        const [repRes, patRes] = await Promise.all([
          fetchReports(role, controller.signal),
          role === "admin" ? fetchPatients(controller.signal) : Promise.resolve(null),
        ]);
        if (controller.signal.aborted) return;

        const map = {};
        for (const p of patRes?.patients || []) {
          if (p.patient_id) map[p.patient_id] = p;
        }
        setPatientsById(map);
        setReports(repRes?.reports || []);
      } catch (err) {
        if (err.name === "AbortError") return;
        if (err.status === 401) {
          logout();
          navigate("/login", { replace: true });
          return;
        }
        setError(err.message || "Failed to load reports.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    load();
    return () => controller.abort();
  }, [role, logout, navigate]);

  const handleDownload = async (report) => {
    const p = patientsById[report.patient_id] || {};
    await downloadReport({
      patientName: p.patientName || report.patient_id,
      age: p.age,
      gender: p.gender,
      doctorName: p.doctorName,
      diagnosis: report.predicted_class,
      confidence: report.confidence,
      remarks: report.remarks,
      date: report.date,
    });
  };

  return (
    <div className="w-full">
      <h1 className="text-4xl font-bold mb-8 text-gray-800">
        {role === "admin" ? "Patient Reports" : "My Reports"}
      </h1>

      {error && (
        <div className="mb-6 rounded-2xl bg-red-50 border border-red-200 px-5 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="bg-white rounded-3xl shadow-lg p-8 border border-gray-100">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-gray-200">
                <th className="py-4 text-gray-600 font-semibold">Patient</th>
                <th className="py-4 text-gray-600 font-semibold">Date</th>
                <th className="py-4 text-gray-600 font-semibold">Prediction</th>
                <th className="py-4 text-gray-600 font-semibold">Confidence</th>
                <th className="py-4 text-gray-600 font-semibold">Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan="5" className="py-12 text-center text-gray-500">
                    Loading reports...
                  </td>
                </tr>
              ) : reports.length > 0 ? (
                reports.map((report, index) => {
                  const patientInfo = patientsById[report.patient_id];
                  const cls = getClass(report.predicted_class);
                  const isNoTumor =
                    String(report.predicted_class || "").toLowerCase() === "notumor";

                  return (
                    <tr
                      key={report.id || index}
                      className="border-b border-gray-100 last:border-0 hover:bg-gray-50 transition"
                    >
                      <td className="py-4 font-medium text-gray-800">
                        {patientInfo?.patientName || report.patient_id || "Unknown"}
                      </td>
                      <td className="text-gray-600">{formatDate(report.date)}</td>
                      <td
                        className={`font-semibold ${
                          isNoTumor ? "text-green-600" : "text-red-600"
                        }`}
                      >
                        {cls ? cls.label : report.predicted_class || "N/A"}
                      </td>
                      <td className="text-gray-600">{formatPercent(report.confidence)}</td>
                      <td>
                        <button
                          onClick={() => setSelected(report)}
                          className="bg-blue-600 text-white px-5 py-2 rounded-xl font-medium hover:bg-blue-700 transition shadow-sm"
                        >
                          View
                        </button>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan="5" className="py-12 text-center text-gray-500">
                    <p className="text-lg mb-2">No reports available.</p>
                    <p className="text-sm">Processed MRI scans will appear here.</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selected && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl shadow-xl max-w-lg w-full p-8">
            <h2 className="text-2xl font-bold text-gray-800 mb-4">Report Details</h2>
            <div className="space-y-2 text-gray-700">
              <p>
                <strong>Patient:</strong>{" "}
                {patientsById[selected.patient_id]?.patientName || selected.patient_id}
              </p>
              <p>
                <strong>Patient ID:</strong> {selected.patient_id}
              </p>
              <p>
                <strong>Date:</strong> {formatDate(selected.date)}
              </p>
              <p>
                <strong>Prediction:</strong>{" "}
                {getClass(selected.predicted_class)?.label || selected.predicted_class}
              </p>
              <p>
                <strong>Confidence:</strong> {formatPercent(selected.confidence)}
              </p>
              <p>
                <strong>Doctor Remarks:</strong> {selected.remarks || "None"}
              </p>
            </div>

            {(() => {
              const predKey = String(selected.predicted_class || "").toLowerCase();
              const expKey = EXPLANATIONS[predKey] ? predKey : "notumor";
              const expText = EXPLANATIONS[expKey]?.[language] || EXPLANATIONS[expKey].en;
              const discText = DISCLAIMERS[language] || DISCLAIMERS.en;
              return (
                <div className="mt-5 rounded-2xl bg-blue-50 border border-blue-200 p-4">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-sm font-semibold text-blue-900">
                      Patient-Friendly Summary
                    </span>
                    <select
                      aria-label="Explanation language"
                      value={language}
                      onChange={(e) => setLanguage(e.target.value)}
                      className="bg-white border border-blue-200 rounded-lg px-2 py-1 text-xs font-medium text-blue-900"
                    >
                      {LANGUAGES.map((lang) => (
                        <option key={lang.code} value={lang.code}>
                          {lang.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <p className="text-sm text-gray-800 leading-relaxed">{expText}</p>
                  <p className="mt-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5">
                    {discText}
                  </p>
                </div>
              );
            })()}

            <div className="flex justify-end gap-3 mt-6">
              <button
                onClick={() => handleDownload(selected)}
                className="bg-green-600 hover:bg-green-700 text-white px-5 py-2 rounded-xl font-medium"
              >
                Download PDF
              </button>
              <button
                onClick={() => setSelected(null)}
                className="bg-slate-200 hover:bg-slate-300 text-gray-800 px-5 py-2 rounded-xl font-medium"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
