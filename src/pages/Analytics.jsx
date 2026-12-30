import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useCase } from "../context/caseContext";
import { fetchAnalytics } from "../lib/api";
import { CLASSES, MODEL_INFO } from "../lib/classes";
import { formatPercent } from "../lib/format";

export default function Analytics() {
  const navigate = useNavigate();
  const { logout } = useCase();

  const [stats, setStats] = useState({
    total_patients: 0,
    mri_uploaded: 0,
    glioma_cases: 0,
    meningioma_cases: 0,
    pituitary_cases: 0,
    notumor_cases: 0,
    accuracy: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    fetchAnalytics(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted && data) setStats(data);
      })
      .catch((err) => {
        if (err.name === "AbortError") return;
        if (err.status === 401) {
          logout();
          navigate("/login", { replace: true });
          return;
        }
        setError(err.message || "Failed to fetch analytics.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [logout, navigate]);

  const totalClassified =
    stats.glioma_cases +
    stats.meningioma_cases +
    stats.pituitary_cases +
    stats.notumor_cases;

  const pct = (count) =>
    totalClassified > 0 ? Math.round((count / totalClassified) * 100) : 0;

  const gliomaPct = pct(stats.glioma_cases);
  const meningiomaPct = pct(stats.meningioma_cases);
  const pituitaryPct = pct(stats.pituitary_cases);
  const notumorPct = pct(stats.notumor_cases);

  const benchmarkAccPct = Number((MODEL_INFO.testAccuracy * 100).toFixed(1));

  return (
    <div className="w-full">
      <h1 className="text-4xl font-bold mb-2 text-gray-800">Analytics Dashboard</h1>
      <p className="text-gray-500 mb-8">
        AI Model Performance &amp; Hospital Statistics{loading ? " (Loading...)" : ""}
      </p>

      {error && (
        <div className="mb-6 rounded-2xl bg-red-50 border border-red-200 px-5 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Statistics Cards */}
      <div className="grid md:grid-cols-4 gap-6 mb-8">
        <div className="bg-white p-6 rounded-2xl shadow-lg border border-gray-100">
          <h3 className="text-gray-500 font-medium">Total Patients</h3>
          <h1 className="text-4xl font-bold mt-3 text-gray-800">{stats.total_patients}</h1>
        </div>

        <div className="bg-white p-6 rounded-2xl shadow-lg border border-gray-100">
          <h3 className="text-gray-500 font-medium">MRI Uploaded</h3>
          <h1 className="text-4xl font-bold mt-3 text-gray-800">{stats.mri_uploaded}</h1>
        </div>

        <div className="bg-white p-6 rounded-2xl shadow-lg border border-gray-100">
          <h3 className="text-gray-500 font-medium">{CLASSES.glioma.label} Cases</h3>
          <h1 className="text-4xl font-bold text-red-600 mt-3">{stats.glioma_cases}</h1>
        </div>

        <div className="bg-white p-6 rounded-2xl shadow-lg border border-gray-100">
          <h3 className="text-gray-500 font-medium">{CLASSES.meningioma.label} Cases</h3>
          <h1 className="text-4xl font-bold text-purple-600 mt-3">{stats.meningioma_cases}</h1>
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-8">
        {/* AI Performance */}
        <div className="bg-white p-8 rounded-2xl shadow-lg border border-gray-100">
          <h2 className="text-2xl font-bold mb-6 text-gray-800">AI Model Metrics</h2>
          <div className="space-y-6">
            <div>
              <div className="flex justify-between font-medium text-gray-700 mb-2">
                <span>Live Mean AI Confidence (Saved Reports)</span>
                <span>{stats.accuracy}%</span>
              </div>
              <div className="w-full bg-gray-100 rounded-full h-3">
                <div
                  className="bg-blue-600 h-3 rounded-full transition-all duration-500"
                  style={{ width: `${Math.min(100, Math.max(0, stats.accuracy))}%` }}
                ></div>
              </div>
            </div>

            <div>
              <div className="flex justify-between font-medium text-gray-700 mb-2">
                <span>
                  Benchmark Evaluation Accuracy ({MODEL_INFO.architecture})
                </span>
                <span>{formatPercent(MODEL_INFO.testAccuracy)}</span>
              </div>
              <div className="w-full bg-gray-100 rounded-full h-3">
                <div
                  className="bg-emerald-500 h-3 rounded-full transition-all duration-500"
                  style={{ width: `${benchmarkAccPct}%` }}
                ></div>
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-sm text-gray-600 space-y-1">
              <p>
                <strong>Static Benchmark Reference:</strong> {MODEL_INFO.architecture} trained for{" "}
                {MODEL_INFO.epochs} epochs on {MODEL_INFO.datasetSize.toLocaleString()} MRI scans.
              </p>
              <p>
                Benchmark split counts: Glioma {MODEL_INFO.distribution.glioma}, Meningioma{" "}
                {MODEL_INFO.distribution.meningioma}, Pituitary{" "}
                {MODEL_INFO.distribution.pituitary}, No Tumor{" "}
                {MODEL_INFO.distribution.notumor}.
              </p>
            </div>
          </div>
        </div>

        {/* Dynamic 4-Class Distribution */}
        <div className="bg-white p-8 rounded-2xl shadow-lg border border-gray-100">
          <h2 className="text-2xl font-bold mb-6 text-gray-800">Class Distribution</h2>
          <div className="space-y-6">
            <div>
              <div className="flex justify-between font-medium mb-2">
                <span className="text-gray-700">{CLASSES.glioma.label}</span>
                <span className="font-bold text-red-600">
                  {stats.glioma_cases} Cases ({gliomaPct}%)
                </span>
              </div>
              <div className="w-full bg-gray-100 rounded-full h-4">
                <div
                  className="bg-red-500 h-4 rounded-full transition-all duration-500"
                  style={{ width: `${gliomaPct}%` }}
                ></div>
              </div>
            </div>

            <div>
              <div className="flex justify-between font-medium mb-2">
                <span className="text-gray-700">{CLASSES.meningioma.label}</span>
                <span className="font-bold text-purple-600">
                  {stats.meningioma_cases} Cases ({meningiomaPct}%)
                </span>
              </div>
              <div className="w-full bg-gray-100 rounded-full h-4">
                <div
                  className="bg-purple-500 h-4 rounded-full transition-all duration-500"
                  style={{ width: `${meningiomaPct}%` }}
                ></div>
              </div>
            </div>

            <div>
              <div className="flex justify-between font-medium mb-2">
                <span className="text-gray-700">{CLASSES.pituitary.label}</span>
                <span className="font-bold text-blue-600">
                  {stats.pituitary_cases} Cases ({pituitaryPct}%)
                </span>
              </div>
              <div className="w-full bg-gray-100 rounded-full h-4">
                <div
                  className="bg-blue-500 h-4 rounded-full transition-all duration-500"
                  style={{ width: `${pituitaryPct}%` }}
                ></div>
              </div>
            </div>

            <div>
              <div className="flex justify-between font-medium mb-2">
                <span className="text-gray-700">{CLASSES.notumor.label}</span>
                <span className="font-bold text-emerald-600">
                  {stats.notumor_cases} Cases ({notumorPct}%)
                </span>
              </div>
              <div className="w-full bg-gray-100 rounded-full h-4">
                <div
                  className="bg-emerald-500 h-4 rounded-full transition-all duration-500"
                  style={{ width: `${notumorPct}%` }}
                ></div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
