import { useCallback, useMemo, useRef, useState } from "react";
import { CaseContext } from "./caseContext";
import { setAuthToken } from "../lib/api";

const RECORDS_KEY = "neuroai_reports";
const DOCTOR_KEY = "neuroai_doctor";
const ROLE_KEY = "userRole";
const PATIENT_KEY = "neuroai_current_patient";

function loadRecords() {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECORDS_KEY));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistRecords(records) {
  try {
    localStorage.setItem(RECORDS_KEY, JSON.stringify(records));
  } catch {
    // storage full or unavailable
  }
}

function loadDoctor() {
  try {
    return sessionStorage.getItem(DOCTOR_KEY);
  } catch {
    return null;
  }
}

function loadRole() {
  try {
    return sessionStorage.getItem(ROLE_KEY) || localStorage.getItem(ROLE_KEY) || null;
  } catch {
    return null;
  }
}

function loadPatient() {
  try {
    const raw = sessionStorage.getItem(PATIENT_KEY) || localStorage.getItem("patient");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

const newId = () =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;

export function CaseProvider({ children }) {
  const [doctor, setDoctor] = useState(loadDoctor);
  const [role, setRole] = useState(loadRole);
  const [patient, setPatient] = useState(loadPatient);
  const [scan, setScan] = useState(null); // { file, preview }
  const [result, setResult] = useState(null);
  const [records, setRecords] = useState(loadRecords);
  const previewRef = useRef(null);

  const revoke = useCallback(() => {
    if (previewRef.current) {
      URL.revokeObjectURL(previewRef.current);
      previewRef.current = null;
    }
  }, []);

  const selectFile = useCallback(
    (file) => {
      revoke();
      setResult(null);
      if (!file) {
        setScan(null);
        return;
      }
      previewRef.current = URL.createObjectURL(file);
      setScan({ file, preview: previewRef.current });
    },
    [revoke]
  );

  const startCase = useCallback(
    (newPatient) => {
      revoke();
      setScan(null);
      setResult(null);
      setPatient(newPatient);
      try {
        if (newPatient) {
          sessionStorage.setItem(PATIENT_KEY, JSON.stringify(newPatient));
          localStorage.setItem("patient", JSON.stringify(newPatient));
        } else {
          sessionStorage.removeItem(PATIENT_KEY);
          localStorage.removeItem("patient");
        }
      } catch {
        // ignore storage errors
      }
    },
    [revoke]
  );

  const endCase = useCallback(() => {
    revoke();
    setScan(null);
    setResult(null);
    setPatient(null);
    try {
      sessionStorage.removeItem(PATIENT_KEY);
      localStorage.removeItem("patient");
    } catch {
      // ignore storage errors
    }
  }, [revoke]);

  const login = useCallback((name, userRole = "admin") => {
    try {
      sessionStorage.setItem(DOCTOR_KEY, name);
      sessionStorage.setItem(ROLE_KEY, userRole);
      localStorage.setItem(ROLE_KEY, userRole);
    } catch {
      // ignore storage errors
    }
    setDoctor(name);
    setRole(userRole);
  }, []);

  const logout = useCallback(() => {
    try {
      sessionStorage.removeItem(DOCTOR_KEY);
      sessionStorage.removeItem(ROLE_KEY);
      localStorage.removeItem(ROLE_KEY);
    } catch {
      // ignore storage errors
    }
    setAuthToken(null);
    endCase();
    setDoctor(null);
    setRole(null);
  }, [endCase]);

  const addRecord = useCallback((record) => {
    const entry = { id: newId(), date: new Date().toISOString(), ...record };
    setRecords((prev) => {
      const next = [entry, ...prev];
      persistRecords(next);
      return next;
    });
    return entry.id;
  }, []);

  const removeRecord = useCallback((id) => {
    setRecords((prev) => {
      const next = prev.filter((r) => r.id !== id);
      persistRecords(next);
      return next;
    });
  }, []);

  const value = useMemo(
    () => ({
      doctor,
      role,
      login,
      logout,
      patient,
      startCase,
      endCase,
      scan,
      selectFile,
      result,
      setResult,
      records,
      addRecord,
      removeRecord,
    }),
    [
      doctor,
      role,
      login,
      logout,
      patient,
      startCase,
      endCase,
      scan,
      selectFile,
      result,
      records,
      addRecord,
      removeRecord,
    ]
  );

  return <CaseContext.Provider value={value}>{children}</CaseContext.Provider>;
}
