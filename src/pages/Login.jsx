import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useCase } from "../context/caseContext";
import { loginUser, registerUser } from "../lib/api";

export default function Login() {
  const navigate = useNavigate();
  const { login } = useCase();

  const [mode, setMode] = useState("login"); // 'login' or 'signup'
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("admin"); // 'admin' or 'patient'
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e?.preventDefault();
    setError("");

    if (!email.trim() || !password) {
      setError("Please enter both email and password.");
      return;
    }
    if (mode === "signup" && password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }

    setSubmitting(true);
    try {
      if (mode === "signup") {
        await registerUser({
          email: email.trim(),
          password,
          name: name.trim() || undefined,
        });
        const data = await loginUser({ email: email.trim(), password, role: "patient" });
        login(data.email, data.role);
        navigate("/reports");
        return;
      }

      const data = await loginUser({ email: email.trim(), password, role });
      login(data.email, data.role);

      if (data.role === "admin") {
        navigate("/dashboard");
      } else {
        navigate("/reports");
      }
    } catch (err) {
      setError(err.message || "Authentication failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="bg-white p-10 rounded-3xl shadow-xl w-full max-w-md"
      >
        <h1 className="text-4xl font-bold text-center mb-2">
          {mode === "login" ? "Welcome Back" : "Create Account"}
        </h1>
        <p className="text-center text-gray-500 mb-8">
          {mode === "login" ? "Login to your account" : "Register for the Patient Portal"}
        </p>

        {mode === "login" && (
          <div className="flex bg-slate-100 p-1 rounded-xl mb-8">
            <button
              type="button"
              onClick={() => setRole("admin")}
              className={`flex-1 py-3 rounded-lg font-semibold transition-all duration-200 ${
                role === "admin"
                  ? "bg-white text-blue-600 shadow-sm"
                  : "text-gray-500 hover:text-gray-700"
              }`}
            >
              Doctor / Admin
            </button>
            <button
              type="button"
              onClick={() => setRole("patient")}
              className={`flex-1 py-3 rounded-lg font-semibold transition-all duration-200 ${
                role === "patient"
                  ? "bg-white text-blue-600 shadow-sm"
                  : "text-gray-500 hover:text-gray-700"
              }`}
            >
              Patient
            </button>
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        <div className="space-y-4 mb-6">
          {mode === "signup" && (
            <input
              type="text"
              placeholder="Full Name (optional)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full border border-gray-200 p-4 rounded-xl outline-none focus:ring-2 focus:ring-blue-500"
            />
          )}
          <input
            type="email"
            placeholder={
              mode === "signup"
                ? "Patient Email"
                : role === "admin"
                  ? "Doctor Email"
                  : "Patient Email"
            }
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full border border-gray-200 p-4 rounded-xl outline-none focus:ring-2 focus:ring-blue-500"
          />
          <input
            type="password"
            placeholder={mode === "signup" ? "Password (min 8 characters)" : "Password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full border border-gray-200 p-4 rounded-xl outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full bg-blue-600 hover:bg-blue-700 transition-colors text-white py-4 rounded-xl font-bold text-lg shadow-md"
        >
          {submitting
            ? "Please wait..."
            : mode === "signup"
              ? "Sign Up as Patient"
              : `Login as ${role === "admin" ? "Admin" : "Patient"}`}
        </button>

        <p className="text-center mt-6 text-gray-600">
          {mode === "login" ? "Don't have an account?" : "Already have an account?"}
          <button
            type="button"
            onClick={() => {
              setError("");
              setMode(mode === "login" ? "signup" : "login");
            }}
            className="text-blue-600 font-semibold ml-2 hover:underline"
          >
            {mode === "login" ? "Sign Up" : "Login"}
          </button>
        </p>
      </form>
    </div>
  );
}
