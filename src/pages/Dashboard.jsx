import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  FaUserInjured,
  FaBrain,
  FaFileMedical,
  FaChartBar,
} from "react-icons/fa";
import { useCase } from "../context/caseContext";
import { fetchAnalytics, fetchPatients, fetchReports } from "../lib/api";
import { CLASSES, MODEL_INFO, getClass } from "../lib/classes";
import { formatDate, formatPercent } from "../lib/format";

export default function Dashboard() {
  const navigate = useNavigate();
  const { logout } = useCase();

  const [analytics, setAnalytics] = useState({
    total_patients: 0,
    mri_uploaded: 0,
    glioma_cases: 0,
    meningioma_cases: 0,
    pituitary_cases: 0,
    notumor_cases: 0,
    accuracy: 0,
  });
  const [recentReports, setRecentReports] = useState([]);
  const [patientMap, setPatientMap] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    async function loadDashboard() {
      setLoading(true);
      try {
        const [statsRes, reportsRes, patientsRes] = await Promise.all([
          fetchAnalytics(controller.signal),
          fetchReports("admin", controller.signal),
          fetchPatients(controller.signal),
        ]);
        if (controller.signal.aborted) return;

        if (statsRes) setAnalytics(statsRes);
        const byId = {};
        for (const p of patientsRes?.patients || []) {
          if (p.patient_id) byId[p.patient_id] = p.patientName || p.patient_id;
        }
        setPatientMap(byId);
        setRecentReports((reportsRes?.reports || []).slice(0, 5));
      } catch (err) {
        if (err.name === "AbortError") return;
        if (err.status === 401) {
          logout();
          navigate("/login", { replace: true });
          return;
        }
        setError(err.message || "Failed to load dashboard data.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    loadDashboard();
    return () => controller.abort();
  }, [logout, navigate]);

  const benchmarkAccuracy = formatPercent(MODEL_INFO.testAccuracy);

  return (
    <div className="w-full">
      {error && (
        <div className="mb-6 rounded-2xl bg-red-50 border border-red-200 px-5 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Statistics */}
      <div className="grid md:grid-cols-4 gap-6 mb-6">
        <div className="bg-white rounded-2xl shadow-lg p-6 border border-gray-100">
          <FaUserInjured className="text-blue-600 text-4xl mb-4" />
          <h3 className="text-gray-500 font-medium">Total Patients</h3>
          <h1 className="text-4xl font-bold mt-2 text-gray-800">{analytics.total_patients}</h1>
        </div>

        <div className="bg-white rounded-2xl shadow-lg p-6 border border-gray-100">
          <FaBrain className="text-emerald-600 text-4xl mb-4" />
          <h3 className="text-gray-500 font-medium">MRI Uploaded</h3>
          <h1 className="text-4xl font-bold mt-2 text-gray-800">{analytics.mri_uploaded}</h1>
        </div>

        <div className="bg-white rounded-2xl shadow-lg p-6 border border-gray-100">
          <FaFileMedical className="text-red-500 text-4xl mb-4" />
          <h3 className="text-gray-500 font-medium">Glioma Cases</h3>
          <h1 className="text-4xl font-bold text-red-600 mt-2">{analytics.glioma_cases}</h1>
        </div>

        <div className="bg-white rounded-2xl shadow-lg p-6 border border-gray-100">
          <FaChartBar className="text-purple-600 text-4xl mb-4" />
          <h3 className="text-gray-500 font-medium">Benchmark Accuracy</h3>
          <h1 className="text-4xl font-bold text-purple-600 mt-2">{benchmarkAccuracy}</h1>
        </div>
      </div>

      {/* 4-Class Breakdown */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
        <div className="bg-white rounded-xl shadow-sm p-4 border border-gray-100 flex justify-between items-center">
          <span className="text-sm font-medium text-gray-600">{CLASSES.glioma.label}</span>
          <span className="font-bold text-rose-600">{analytics.glioma_cases}</span>
        </div>
        <div className="bg-white rounded-xl shadow-sm p-4 border border-gray-100 flex justify-between items-center">
          <span className="text-sm font-medium text-gray-600">{CLASSES.meningioma.label}</span>
          <span className="font-bold text-purple-600">{analytics.meningioma_cases}</span>
        </div>
        <div className="bg-white rounded-xl shadow-sm p-4 border border-gray-100 flex justify-between items-center">
          <span className="text-sm font-medium text-gray-600">{CLASSES.pituitary.label}</span>
          <span className="font-bold text-blue-600">{analytics.pituitary_cases}</span>
        </div>
        <div className="bg-white rounded-xl shadow-sm p-4 border border-gray-100 flex justify-between items-center">
          <span className="text-sm font-medium text-gray-600">{CLASSES.notumor.label}</span>
          <span className="font-bold text-emerald-600">{analytics.notumor_cases}</span>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="grid md:grid-cols-3 gap-6 mb-8">
        <button
          onClick={() => navigate("/patient-form")}
          className="bg-blue-600 hover:bg-blue-700 transition text-white p-8 rounded-2xl shadow-lg text-left"
        >
          <h2 className="text-2xl font-bold">Register Patient</h2>
          <p className="mt-2 text-blue-100">Add new patient record</p>
        </button>

        <button
          onClick={() => navigate("/upload")}
          className="bg-emerald-600 hover:bg-emerald-700 transition text-white p-8 rounded-2xl shadow-lg text-left"
        >
          <h2 className="text-2xl font-bold">MRI Analysis</h2>
          <p className="mt-2 text-emerald-100">Upload MRI scan</p>
        </button>

        <button
          onClick={() => navigate("/reports")}
          className="bg-purple-600 hover:bg-purple-700 transition text-white p-8 rounded-2xl shadow-lg text-left"
        >
          <h2 className="text-2xl font-bold">Reports</h2>
          <p className="mt-2 text-purple-100">View MRI reports</p>
        </button>
      </div>

      {/* AI Status */}
      <div className="bg-gradient-to-r from-emerald-500 to-teal-600 text-white rounded-2xl shadow-lg p-8 mb-8">
        <h2 className="text-3xl font-bold">AI Model Status</h2>
        <p className="mt-3 text-emerald-50">{MODEL_INFO.architecture} + Grad-CAM Enabled</p>
        <p className="text-emerald-50">
          Benchmark Evaluation Accuracy: {benchmarkAccuracy} ({MODEL_INFO.datasetSize.toLocaleString()} MRIs,{" "}
          {MODEL_INFO.epochs} epochs)
        </p>
        <div className="bg-white text-emerald-700 inline-block px-4 py-2 rounded-full mt-4 font-bold shadow-sm">
          ONLINE
        </div>
      </div>

      {/* Recent Reports */}
      <div className="bg-white rounded-2xl shadow-lg p-8 border border-gray-100">
        <h2 className="text-2xl font-bold mb-6 text-gray-800">Recent MRI Reports</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-gray-200">
                <th className="py-4 text-gray-600 font-semibold">Patient</th>
                <th className="py-4 text-gray-600 font-semibold">Date</th>
                <th className="py-4 text-gray-600 font-semibold">Diagnosis</th>
                <th className="py-4 text-gray-600 font-semibold">Confidence</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan="4" className="py-8 text-center text-gray-500">
                    Loading recent reports...
                  </td>
                </tr>
              ) : recentReports.length > 0 ? (
                recentReports.map((c, index) => {
                  const cls = getClass(c.predicted_class);
                  const isNoTumor = String(c.predicted_class || "").toLowerCase() === "notumor";
                  return (
                    <tr
                      key={c.id || index}
                      className="border-b border-gray-100 last:border-0 hover:bg-gray-50 transition"
                    >
                      <td className="py-4 font-medium text-gray-800">
                        {patientMap[c.patient_id] || c.patient_id || "Unknown"}
                      </td>
                      <td className="text-gray-600">{formatDate(c.date)}</td>
                      <td className={`font-semibold ${isNoTumor ? "text-green-600" : "text-red-600"}`}>
                        {cls ? cls.label : c.predicted_class || "N/A"}
                      </td>
                      <td className="text-gray-600">{formatPercent(c.confidence)}</td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan="4" className="py-8 text-center text-gray-500">
                    No reports generated yet. Register a patient and upload an MRI to see results here.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
