# Student Result Analyzer — FastAPI Backend

Production-ready backend for the Student Result Analyzer built for Nirmala College of Engineering Technology & Management (affiliated with APJ Abdul Kalam Technological University - KTU).

## Architecture Highlights
- **FastAPI** on Python 3.11 with asynchronous endpoint handling
- **PostgreSQL 16** relational persistence with composite B-Tree indexes
- **SQLAlchemy 2.0 (asyncio)** ORM with **Alembic** schema migrations
- **Rule-based deterministic PDF parser** (`pdfplumber`) for:
  - Course Book Details Report
  - Semester Grade Card Report
  - University Regular & Supplementary Result Sheets
- **Scheme-Aware Grading Engine** supporting KTU 2015, 2019, and 2024 regulations
- **Supplementary Result Merge Resolver** that recalculates active backlogs and CGPA while preserving sitting history
- **openpyxl Report Exporter** generating the 5 official Principal Excel report templates with exact styling, cell merges, and formulas
- **Role-Based Access Control (RBAC)** enforcing `admin` vs `principal` permissions via JWT access and refresh tokens

---

## Running with Docker Compose (Recommended)

From the project root:

```bash
docker compose up --build
```

This starts:
1. `sra_postgres`: PostgreSQL 16 on port `5432` with healthchecks.
2. `sra_backend`: FastAPI running on port `8000`, runs Alembic migrations, runs database seeder, and starts uvicorn with hot-reload.
3. `sra_frontend`: React application on port `3000`.

Interactive Swagger API Documentation:
- `http://localhost:8000/docs`

---

## Running Locally Without Docker

### 1. Requirements
- Python 3.10+
- PostgreSQL 15+

### 2. Setup Virtual Environment
```bash
cd backend
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
```

### 3. Environment Variables
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
Ensure `DATABASE_URL` points to your PostgreSQL instance:
```
DATABASE_URL=postgresql+asyncpg://postgres:postgres@localhost:5432/result_analyzer
```

### 4. Database Migrations & Initial Seed
```bash
alembic upgrade head
python -m app.core.seed
```

Default seeded credentials:
- **Admin**: `admin` / `admin123` (Full edit, upload, and audit permissions)
- **Principal**: `principal` / `principal123` (Read-only analytics and report export)

### 5. Start Server
```bash
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```
