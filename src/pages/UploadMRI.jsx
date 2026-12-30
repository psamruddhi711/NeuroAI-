import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import CredentialSmsStatus from "../components/CredentialSmsStatus";
import { useCase } from "../context/caseContext";

const ALLOWED_EXTENSIONS = [".png", ".jpg", ".jpeg"];
const ALLOWED_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/jpg"]);
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

export default function UploadMRI() {
  const navigate = useNavigate();
  const { patient, scan, selectFile } = useCase();
  const [error, setError] = useState("");

  const handleFileChange = (e) => {
    setError("");
    const selectedFile = e.target.files?.[0];
    if (!selectedFile) {
      selectFile(null);
      return;
    }

    const nameLower = selectedFile.name.toLowerCase();
    const hasValidExt = ALLOWED_EXTENSIONS.some((ext) => nameLower.endsWith(ext));
    const hasValidMime = !selectedFile.type || ALLOWED_MIME_TYPES.has(selectedFile.type.toLowerCase());

    if (!hasValidExt || !hasValidMime) {
      e.target.value = "";
      selectFile(null);
      setError("Invalid file format. Please select a PNG, JPG, or JPEG MRI image.");
      return;
    }

    if (selectedFile.size === 0) {
      e.target.value = "";
      selectFile(null);
      setError("Selected file is empty.");
      return;
    }

    if (selectedFile.size > MAX_FILE_BYTES) {
      e.target.value = "";
      selectFile(null);
      setError("File exceeds the 10 MB maximum upload limit.");
      return;
    }

    selectFile(selectedFile);
  };

  const handleUpload = () => {
    setError("");
    if (!scan?.file) {
      setError("Please select an MRI scan before starting analysis.");
      return;
    }
    navigate("/processing", { state: { file: scan.file, preview: scan.preview } });
  };

  return (
    <div className="min-h-screen bg-slate-100 p-8">
      <div className="max-w-4xl mx-auto bg-white p-10 rounded-3xl shadow">
        <h1 className="text-4xl font-bold mb-3">MRI Upload</h1>
        <p className="text-gray-500 mb-6">Upload patient&apos;s MRI scan for AI analysis</p>

        {patient?.patient_id ? (
          <div className="mb-6 rounded-2xl bg-blue-50 border border-blue-200 px-5 py-3 text-sm text-blue-900 flex flex-wrap gap-4">
            <span>
              <strong>Patient:</strong> {patient.patientName}
            </span>
            <span>
              <strong>ID:</strong> {patient.patient_id}
            </span>
            <span>
              <strong>Age / Gender:</strong> {patient.age} / {patient.gender}
            </span>
            {patient.portal_email && (
              <span>
                <strong>Portal Email:</strong> {patient.portal_email}
              </span>
            )}
            {patient.temporary_password && (
              <span>
                <strong>Temp Password:</strong> {patient.temporary_password}
              </span>
            )}
            <CredentialSmsStatus patient={patient} compact />
          </div>
        ) : (
          <div className="mb-6 rounded-2xl bg-amber-50 border border-amber-200 px-5 py-3 text-sm text-amber-900">
            No patient registered for this scan yet.{" "}
            <Link to="/patient-form" className="font-semibold underline">
              Register patient first
            </Link>{" "}
            to link the report in MongoDB.
          </div>
        )}

        {error && (
          <div className="mb-6 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        <div className="border-2 border-dashed border-blue-400 rounded-2xl p-12 text-center">
          <input
            type="file"
            accept=".png,.jpg,.jpeg,image/png,image/jpeg"
            onChange={handleFileChange}
            className="mb-5"
          />

          <p className="text-xs text-gray-500">Accepted formats: PNG, JPG, JPEG (max 10 MB)</p>

          {scan?.preview && (
            <div className="mt-6">
              <img
                src={scan.preview}
                alt="MRI Preview"
                className="w-80 mx-auto rounded-xl shadow-lg"
              />
              <p className="mt-4 font-semibold text-green-600">{scan.file.name}</p>
            </div>
          )}
        </div>

        <div className="flex justify-end mt-8">
          <button
            onClick={handleUpload}
            className="bg-blue-600 hover:bg-blue-700 text-white px-8 py-4 rounded-xl"
          >
            Analyze MRI →
          </button>
        </div>
      </div>
    </div>
  );
}
