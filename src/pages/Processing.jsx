import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useCase } from "../context/caseContext";
import { predict } from "../lib/api";

export default function Processing() {
  const navigate = useNavigate();
  const location = useLocation();
  const { scan, setResult, logout } = useCase();

  useEffect(() => {
    const file = location.state?.file || scan?.file;
    const preview = location.state?.preview || scan?.preview;

    if (!file) {
      navigate("/upload", { replace: true });
      return;
    }

    const controller = new AbortController();

    const processScan = async () => {
      try {
        const data = await predict(file, controller.signal);
        if (controller.signal.aborted) return;
        setResult(data);
        navigate("/result", { state: { result: data, preview }, replace: true });
      } catch (err) {
        if (err.name === "AbortError") return;
        if (err.status === 401) {
          logout();
          navigate("/login", { replace: true });
          return;
        }
        alert(err.message || "Failed to connect to the AI Server.");
        navigate("/upload", { replace: true });
      }
    };

    processScan();

    return () => controller.abort();
  }, [navigate, location.state, scan, setResult, logout]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-100">
      <div className="bg-white p-12 rounded-3xl shadow text-center">
        <div className="animate-spin rounded-full h-24 w-24 border-b-4 border-blue-600 mx-auto"></div>
        <h1 className="text-3xl font-bold mt-8">Processing MRI Scan</h1>
        <p className="text-gray-500 mt-3">AI model is analyzing the image...</p>
      </div>
    </div>
  );
}
