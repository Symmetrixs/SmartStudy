# SmartStudy

SmartStudy is a full stack study assistant for university students. It turns lecture material into clean study notes, generates quizzes from those notes, tracks quiz scores and study habits, and answers questions through a chatbot that draws on the student's own notes. All AI features run on a local Llama 3 model through Ollama, so no lecture content is sent to a paid cloud AI service.

Built as a solo project for students at Universiti Teknikal Malaysia Melaka (UTeM).

## Features

* **Note upload and import.** Upload PDF, PowerPoint or Word files, write notes by hand, or import course files directly from the UTeM ULearn portal.
* **AI note simplification.** Converts raw lecture notes into a structured, exam ready study guide in Markdown with headings, bold key terms and a Key Takeaways section. Results are cached per note.
* **Quiz generation.** Generates multiple choice questions or structured long answer questions (with marks, a model answer and marking key points) from a single note or from every note in a subject, at a chosen difficulty.
* **Hallucination checks.** Every generated quiz answer is checked against the source material with exact and fuzzy matching. Unsupported questions are dropped and regenerated automatically. Summaries go through a second model pass that fact checks the summary against the source and triggers a stricter rewrite if needed.
* **Scoring and evaluation.** Multiple choice quizzes are marked automatically. Structured questions are self marked against the model answer and key points. Results are saved per user.
* **AI chatbot.** A study assistant that ranks the student's notes by keyword relevance, uses the most relevant ones as context, cites which note it used, and falls back to general knowledge when no note applies.
* **Progress dashboard.** Notes simplified, quizzes taken, average quiz score, weekly study hours, current and best study streak.
* **Study scheduler and timer.** Plan study sessions, log focused time with a built in timer, and receive in app reminder notifications shortly before each session starts.
* **Accounts.** Registration restricted to UTeM student emails, hashed passwords with bcrypt, profile editing and password reset.

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | React 18, Vite 5, plain CSS |
| Backend | Python 3.11, Flask 3.1, Flask CORS, APScheduler |
| Database and storage | Supabase (PostgreSQL and file storage) |
| AI | Ollama running Meta Llama 3 locally |
| Document parsing | pypdf, PyMuPDF, python pptx, python docx, LibreOffice |
| Portal import | Playwright (headless Chromium), BeautifulSoup |
| Deployment | Docker Compose, Nginx |

## How the AI works

SmartStudy talks to Ollama over its REST API (`POST /api/generate`, non streaming). The model is set by the `OLLAMA_MODEL` environment variable and defaults to `llama3`. Low temperatures are used for factual tasks (0.1 for fact checking, 0.3 for summaries) and slightly higher ones for quizzes and chat (0.45 to 0.5). Quiz and checker prompts ask the model for strict JSON, and the backend includes a tolerant parser that recovers questions even when the model wraps the JSON in extra text or splits it across several arrays.

No embeddings or vector database are used. Retrieval for the chatbot is a lightweight keyword relevance score with stopword filtering, which keeps the system simple and fast on a CPU only machine.

## Project structure

```
SmartStudy/
  Backend/
    app/
      ai.py            Ollama calls, summaries, quizzes, chatbot, verification
      reminders.py     Background reminder scheduler
      routes/          auth, notes, quiz, chatbot, progress, scheduler, timer, notifications, scraper
      scraper/         ULearn portal import
    supabase_schema.sql
    requirements.txt
    run.py
  Frontend/
    src/pages/         Dashboard, Notes, Quiz, Chatbot, Progress, Scheduler, Profile, auth pages
    src/components/    Notification bell, study timer
  Docker/              Compose file, Dockerfiles, Nginx config, .env.example
```

## Getting started

### 1. Requirements

* Docker Desktop
* Ollama installed on the host machine
* A Supabase project

### 2. Set up the model

```
ollama pull llama3
ollama serve
```

### 3. Set up the database

Run `Backend/supabase_schema.sql` and then `Backend/migration_notifications.sql` in the Supabase SQL editor.

### 4. Configure environment variables

Copy `Docker/.env.example` to `Docker/.env` and fill in your Supabase URL and keys, a Flask secret key, and the API base URL. The real `.env` file is ignored by git and must never be committed.

### 5. Run with Docker

```
cd Docker
docker compose up --build
```

The frontend is served at http://localhost:3000 and the API at http://localhost:5000. The backend reaches Ollama on the host through `host.docker.internal`.

### Running without Docker

Backend:

```
cd Backend
pip install -r requirements.txt
playwright install chromium
python run.py
```

Frontend:

```
cd Frontend
npm install
npm run dev
```

## Notes

* ULearn credentials entered for the portal import are used in memory only for that session and are never stored.
* Generation runs on the local machine, so response time depends on your hardware. A CPU only setup works but is slower on long notes.

## Author

Saillesh, built as a solo project.
