import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useCase } from "../context/caseContext";
import { createPatient } from "../lib/api";

export default function PatientForm() {
  const navigate = useNavigate();
  const { startCase, logout } = useCase();

  const [patient, setPatient] = useState({
    patientName: "",
    age: "",
    gender: "",
    phone: "",
    address: "",
    symptoms: "",
    medicalHistory: "",
    emergencyContact: "",
    doctorName: "Dr. Sharma",
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const handleChange = (e) => {
    setPatient((prev) => ({
      ...prev,
      [e.target.name]: e.target.value,
    }));
  };

  const handleSubmit = async () => {
    setError("");
    if (
      !patient.patientName.trim() ||
      !patient.age ||
      !patient.gender ||
      !patient.phone.trim()
    ) {
      setError("Please fill in all required fields (Name, Age, Gender, Phone).");
      return;
    }

    const numericAge = Number(patient.age);
    if (!Number.isFinite(numericAge) || numericAge < 0 || numericAge > 130) {
      setError("Please enter a valid age between 0 and 130.");
      return;
    }

    setSubmitting(true);
    try {
      const saved = await createPatient(patient);
      const registeredPatient = {
        ...patient,
        age: numericAge,
        patient_id: saved.patient_id,
        portal_email: saved.portal_email,
        temporary_password: saved.temporary_password,
        sms_status: saved.sms_status,
        sms_to: saved.sms_to,
        sms_detail: saved.sms_detail,
      };
      startCase(registeredPatient);
      navigate("/upload");
    } catch (err) {
      if (err.status === 401) {
        logout();
        navigate("/login");
        return;
      }
      setError(err.message || "Failed to register patient.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 p-8">
      <div className="max-w-5xl mx-auto bg-white rounded-3xl shadow-lg p-10">
        <h1 className="text-4xl font-bold mb-2">Register Patient</h1>
        <p className="text-gray-500 mb-8">Enter patient information before MRI analysis</p>

        {error && (
          <div className="mb-6 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        <div className="grid md:grid-cols-2 gap-5">
          <input
            type="text"
            name="patientName"
            placeholder="Patient Name *"
            value={patient.patientName}
            className="border p-4 rounded-xl"
            onChange={handleChange}
          />

          <input
            type="number"
            name="age"
            placeholder="Age *"
            min="0"
            max="130"
            value={patient.age}
            className="border p-4 rounded-xl"
            onChange={handleChange}
          />

          <select
            name="gender"
            value={patient.gender}
            className="border p-4 rounded-xl"
            onChange={handleChange}
          >
            <option value="">Select Gender *</option>
            <option>Male</option>
            <option>Female</option>
            <option>Other</option>
          </select>

          <input
            type="text"
            name="phone"
            placeholder="Phone Number *"
            value={patient.phone}
            className="border p-4 rounded-xl"
            onChange={handleChange}
          />

          <input
            type="text"
            name="doctorName"
            placeholder="Doctor Name"
            className="border p-4 rounded-xl"
            value={patient.doctorName}
            onChange={handleChange}
          />

          <input
            type="text"
            name="emergencyContact"
            placeholder="Emergency Contact"
            value={patient.emergencyContact}
            className="border p-4 rounded-xl"
            onChange={handleChange}
          />
        </div>

        <textarea
          name="address"
          rows="3"
          placeholder="Patient Address"
          value={patient.address}
          className="w-full border p-4 rounded-xl mt-5"
          onChange={handleChange}
        />

        <textarea
          name="symptoms"
          rows="4"
          placeholder="Symptoms"
          value={patient.symptoms}
          className="w-full border p-4 rounded-xl mt-5"
          onChange={handleChange}
        />

        <textarea
          name="medicalHistory"
          rows="4"
          placeholder="Medical History"
          value={patient.medicalHistory}
          className="w-full border p-4 rounded-xl mt-5"
          onChange={handleChange}
        />

        <div className="flex justify-end mt-8">
          <button
            onClick={handleSubmit}
            disabled={submitting}
            className="bg-blue-600 hover:bg-blue-700 text-white px-8 py-4 rounded-xl"
          >
            {submitting ? "Saving..." : "Save & Continue →"}
          </button>
        </div>
      </div>
    </div>
  );
}
