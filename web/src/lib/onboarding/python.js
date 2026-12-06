export default {
  id: 'python',
  label: 'Python',
  icon: 'terminal',
  summary: 'Building Python services: project setup with uv, typed code, pytest, and web APIs with FastAPI and Django.',
  modules: [
    {
      id: "python",
      title: "Python essentials",
      tags: ["Python 3", "uv", "Ruff", "pytest", "type hints"],
      summary: "Set up a modern Python project: one tool for environments and dependencies, one for lint and format, typed code and pytest.",
      sections: [
        {
          heading: "Project setup",
          items: [
            "Use a **supported Python 3 release** (check the status page; avoid versions past end of life).",
            "**uv** manages Python versions, virtual environments, dependencies and the lockfile (`uv.lock`) in one fast tool. Poetry or pip with `venv` also work; pick one per repo.",
            "Declare everything in `pyproject.toml`; commit the lockfile.",
            "**Ruff** lints and formats (replaces flake8, isort and black). Run `ruff check` and `ruff format` in CI.",
          ],
        },
        {
          heading: "Write maintainable Python",
          items: [
            "Add **type hints** to every function and check them with mypy or pyright in CI.",
            "Validate input at the edge with **Pydantic** models rather than passing raw dicts around.",
            "Test with **pytest**: plain `assert`, fixtures for setup, `pytest-cov` for coverage, and `pytest -x` to stop at the first failure.",
            "Use `async` code only with async libraries all the way down (an async web framework, an async DB driver).",
          ],
        },
      ],
      code: {
        label: "Start a project with uv",
        text: `uv init my-service && cd my-service
  uv add fastapi "uvicorn[standard]" pydantic
  uv add --dev pytest pytest-cov ruff mypy
  uv run ruff check . && uv run pytest`,
      },
      links: [
        {
          label: "Python docs",
          url: "https://docs.python.org/3/",
        },
        {
          label: "Python version status",
          url: "https://devguide.python.org/versions/",
        },
        {
          label: "uv",
          url: "https://docs.astral.sh/uv/",
        },
        {
          label: "Ruff",
          url: "https://docs.astral.sh/ruff/",
        },
        {
          label: "pytest",
          url: "https://docs.pytest.org/en/stable/",
        },
        {
          label: "mypy",
          url: "https://mypy.readthedocs.io/en/stable/",
        },
      ],
      notes: [
        "Never install packages into the system Python; always work in the project environment (`uv run`, or an activated venv).",
        "Mutable default arguments (`def f(items=[])`) are shared between calls. Use `None` and create the list inside.",
        "Pin the Python version for the project (`.python-version` or `requires-python`) so CI and laptops match.",
      ],
      troubleshooting: [
        [
          "`ModuleNotFoundError` though the package is installed",
          "It is installed in a different interpreter. Run through `uv run` or check `which python` in the active environment.",
        ],
        [
          "\"externally-managed-environment\" from pip",
          "Your OS protects its Python. Create a virtual environment (`uv venv`) instead of using `--break-system-packages`.",
        ],
        [
          "Tests pass locally, fail in CI",
          "Install from the lockfile in CI (`uv sync --locked`) and check for tests that depend on order, time zones or network.",
        ],
      ],
      video: {
        id: "x7X9w_GIm1s",
        title: "Python in 100 Seconds",
        channel: "Fireship",
      },
      visual: {
        kind: "terminal",
        caption: "A healthy Python project check",
        lines: [
          "$ uv sync --locked",
          "$ uv run ruff check . && uv run ruff format --check .",
          "All checks passed!",
          "$ uv run pytest --cov",
          "======== 42 passed in 1.8s ========   TOTAL coverage 87%",
        ],
      },
    },
    {
      id: "python-web",
      title: "Python web frameworks",
      tags: ["FastAPI", "Django", "SQLAlchemy"],
      summary: "FastAPI for typed APIs and microservices, Django when you want batteries included (ORM, admin, auth).",
      sections: [
        {
          heading: "Which one",
          rows: [
            [
              "FastAPI",
              "Async, type-hint driven APIs with Pydantic validation and an OpenAPI document and docs page generated for you. Pair it with SQLAlchemy and Alembic for the database.",
            ],
            [
              "Django",
              "A full framework: ORM, migrations, admin site, authentication, forms. Add Django REST Framework or Django Ninja for APIs. Secure defaults (CSRF, XSS escaping) out of the box.",
            ],
            ["Flask", "Minimal and flexible; you choose every extension yourself."],
          ],
        },
        {
          heading: "Production notes",
          items: [
            "Run FastAPI behind an ASGI server (Uvicorn, or Gunicorn with Uvicorn workers); Django behind Gunicorn or an ASGI server.",
            "Use dependency injection (FastAPI `Depends`) for the DB session and the current user so tests can override them.",
            "Run `python manage.py check --deploy` before a Django release.",
          ],
        },
      ],
      code: {
        label: "A FastAPI endpoint and its test",
        text: `from fastapi import FastAPI
  from fastapi.testclient import TestClient
  from pydantic import BaseModel
  
  app = FastAPI()
  
  class Item(BaseModel):
      name: str
      price: float
  
  @app.post("/items", status_code=201)
  def create_item(item: Item) -> Item:
      return item
  
  def test_create_item():
      res = TestClient(app).post("/items", json={"name": "pen", "price": 1.5})
      assert res.status_code == 201`,
      },
      links: [
        {
          label: "FastAPI",
          url: "https://fastapi.tiangolo.com/",
        },
        {
          label: "Django docs",
          url: "https://docs.djangoproject.com/en/stable/",
        },
        {
          label: "Django deployment checklist",
          url: "https://docs.djangoproject.com/en/stable/howto/deployment/checklist/",
        },
        {
          label: "Pydantic",
          url: "https://docs.pydantic.dev/latest/",
        },
        {
          label: "SQLAlchemy",
          url: "https://docs.sqlalchemy.org/",
        },
      ],
      notes: [
        "A blocking call (a sync DB driver, `requests`, `time.sleep`) inside an `async def` endpoint blocks every request. Use `def` endpoints for blocking code or async libraries.",
        "Django: never run with `DEBUG = True` in production, and set `ALLOWED_HOSTS`.",
        "Keep the generated OpenAPI docs (`/docs`) off or protected in production if the API is private.",
      ],
      troubleshooting: [
        [
          "FastAPI returns 422 Unprocessable Entity",
          "The request did not match the Pydantic model. The response body lists the failing field; check names, types and the `Content-Type: application/json` header.",
        ],
        [
          "Django static files 404 in production",
          "Run `collectstatic` and serve them with WhiteNoise, a CDN or the web server.",
        ],
        [
          "\"Database is locked\" or too many connections",
          "Use a connection pool sized for your workers, and close sessions per request (a dependency with `yield`).",
        ],
      ],
      video: {
        id: "tLKKmouUams",
        title: "FastAPI Course for Beginners",
        channel: "freeCodeCamp.org",
      },
      visual: {
        kind: "flow",
        caption: "A FastAPI request",
        steps: [
          {
            label: "Uvicorn",
            note: "ASGI server",
          },
          {
            label: "Router",
            note: "path + method",
          },
          {
            label: "Depends()",
            note: "DB session, current user",
          },
          {
            label: "Pydantic",
            note: "validate body → 422 if wrong",
            tone: "warn",
          },
          {
            label: "Handler",
            note: "returns a model → JSON",
            tone: "ok",
          },
        ],
      },
    },
  ],
};
