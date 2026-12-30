import os
import sys
import uuid

import mongomock
import pytest
from fastapi.testclient import TestClient
from pymongo import MongoClient

# Ensure repo root is importable
ROOT_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

import backend.main as backend_main  # noqa: E402


@pytest.fixture()
def isolated_db():
    """Provide an isolated MongoDB database (real TEST_MONGO_URI if set, else mongomock)."""
    test_uri = os.getenv("TEST_MONGO_URI")
    db_name = f"neuroai_test_{uuid.uuid4().hex[:8]}"

    if test_uri:
        mongo_client = MongoClient(test_uri, serverSelectionTimeoutMS=5000, tz_aware=True)
        test_db = mongo_client[db_name]
    else:
        mongo_client = mongomock.MongoClient(tz_aware=True)
        test_db = mongo_client[db_name]

    orig_users = backend_main.users_collection
    orig_patients = backend_main.patients_collection
    orig_reports = backend_main.reports_collection
    orig_sessions = backend_main.sessions_collection

    backend_main.users_collection = test_db["users"]
    backend_main.patients_collection = test_db["patients"]
    backend_main.reports_collection = test_db["reports"]
    backend_main.sessions_collection = test_db["sessions"]

    backend_main.ensure_indexes()

    yield test_db

    try:
        mongo_client.drop_database(db_name)
    finally:
        mongo_client.close()
        backend_main.users_collection = orig_users
        backend_main.patients_collection = orig_patients
        backend_main.reports_collection = orig_reports
        backend_main.sessions_collection = orig_sessions


@pytest.fixture()
def client(isolated_db):
    """FastAPI TestClient backed by the isolated test database with a seeded admin."""
    admin_email = "admin.test@neuroai.local"
    admin_password = "AdminStrong#2026"
    backend_main.users_collection.insert_one(
        {
            "email": admin_email,
            "password_hash": backend_main.hash_password(admin_password),
            "role": "admin",
        }
    )

    with TestClient(backend_main.app) as tc:
        tc.admin_credentials = {
            "email": admin_email,
            "password": admin_password,
            "role": "admin",
        }
        yield tc
