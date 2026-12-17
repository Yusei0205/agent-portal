export default {
  python: {
    useCases: [
      ['Backend APIs', 'FastAPI or Django services behind the web and mobile apps.'],
      ['Automation and scripts', 'Data clean-up, report generation, calling cloud APIs with boto3.'],
      ['Data and AI', 'pandas for data, scikit-learn or PyTorch for models, SDKs for LLM providers.'],
    ],
    guide: [
      { title: 'Install uv', text: 'uv installs Python itself, so you do not need a system Python.', code: '# macOS / Linux\ncurl -LsSf https://astral.sh/uv/install.sh | sh\n# Windows (PowerShell)\npowershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"\nuv --version' },
      { title: 'Create a project', code: 'uv init invoices --package\ncd invoices\nuv python pin 3.13\nuv add pydantic\nuv add --dev pytest pytest-cov ruff mypy' },
      { title: 'Write typed code', code: '# src/invoices/totals.py\nfrom decimal import Decimal\n\ndef total(prices: list[Decimal], tax_rate: Decimal) -> Decimal:\n    if tax_rate < 0:\n        raise ValueError("tax_rate must be >= 0")\n    subtotal = sum(prices, Decimal("0"))\n    return (subtotal * (1 + tax_rate)).quantize(Decimal("0.01"))' },
      { title: 'Test it with pytest', code: '# tests/test_totals.py\nfrom decimal import Decimal\nimport pytest\nfrom invoices.totals import total\n\ndef test_adds_tax():\n    assert total([Decimal("10.00"), Decimal("5.00")], Decimal("0.09")) == Decimal("16.35")\n\ndef test_rejects_negative_tax():\n    with pytest.raises(ValueError):\n        total([], Decimal("-1"))' },
      { title: 'Run every check', code: 'uv run ruff format .\nuv run ruff check .\nuv run mypy src\nuv run pytest --cov=invoices --cov-report=term-missing' },
      { title: 'Build a package', code: 'uv build   # creates dist/*.whl and dist/*.tar.gz' },
    ],
    commands: [
      ['uv sync', 'Install exactly what `uv.lock` says (use `--locked` in CI).'],
      ['uv add <pkg> / uv remove <pkg>', 'Change dependencies and the lockfile.'],
      ['uv run <cmd>', 'Run a command inside the project environment.'],
      ['uv tree', 'Show the dependency tree.'],
      ['uv run pytest -k name -x -vv', 'Run matching tests, stop at the first failure, verbose.'],
      ['uv run python -m pdb script.py', 'Step through a script in the debugger (or use `breakpoint()`).'],
    ],
    libraries: [
      ['[PyPI](https://pypi.org/)', 'Find packages, versions, licences and their repositories.'],
      ['[Python standard library](https://docs.python.org/3/library/index.html)', 'Check here before adding a dependency.'],
      ['[uv docs](https://docs.astral.sh/uv/)', 'Projects, lockfiles, Python versions.'],
      ['[pytest docs](https://docs.pytest.org/en/stable/)', 'Fixtures, parametrize, markers.'],
    ],
    verify: [
      '`ruff check`, `mypy` and `pytest` are all clean.',
      'Coverage report shows the new branches are tested (`--cov-report=term-missing`).',
      'A fresh clone works with `uv sync --locked && uv run pytest`.',
    ],
    rootCause: [
      'Put `breakpoint()` on the failing line, run the test, and inspect variables with `p name` and `pp obj`; `w` shows where you are.',
      '`ImportError` or the wrong version: `uv run python -c "import x, sys; print(x.__file__, sys.executable)"` shows which interpreter and which copy you are using.',
    ],
    explain: [
      'Why use `Decimal` for money instead of `float`?',
      'What does the lockfile guarantee that `pyproject.toml` does not?',
      'What is a virtual environment and why does each project have its own?',
    ],
    workshop: {
      title: 'CLI invoice calculator, tested',
      duration: '90 min',
      goal: 'A complete small Python project: structure, types, tests, lint and packaging.',
      prerequisites: ['uv installed'],
      steps: [
        { title: 'Scaffold', text: 'Follow the guide to create the project and the `total` function.' },
        { title: 'Read a CSV', text: 'Add `invoices/cli.py` that reads `items.csv` (name, price) and prints the total. Use the `csv` module from the standard library.' },
        { title: 'Parametrized tests', code: '@pytest.mark.parametrize("prices,tax,expected", [\n    ([], "0.09", "0.00"),\n    (["0.10", "0.20"], "0", "0.30"),\n])\ndef test_totals(prices, tax, expected):\n    assert total([Decimal(p) for p in prices], Decimal(tax)) == Decimal(expected)' },
        { title: 'Break it with float', text: 'Change the code to use `float` and watch `0.1 + 0.2` fail the test. Explain why.' },
        { title: 'Add an entry point', text: 'Add `[project.scripts] invoices = "invoices.cli:main"` to `pyproject.toml`, then run `uv run invoices items.csv`.' },
      ],
      checkpoints: ['All checks pass', 'Coverage above 90%', 'You can explain the float bug'],
    },
  },

  'python-web': {
    useCases: [
      ['An orders API for a mobile app', 'FastAPI with Pydantic models, SQLAlchemy for PostgreSQL, Alembic migrations, JWT auth.'],
      ['An internal back-office tool', 'Django with its admin site gives CRUD screens in an afternoon.'],
      ['A webhook receiver', 'A small FastAPI endpoint that verifies a signature, stores the event and returns 200 fast.'],
    ],
    guide: [
      { title: 'Create a FastAPI project', code: 'uv init orders-api && cd orders-api\nuv add "fastapi[standard]" sqlalchemy alembic\nuv add --dev pytest httpx' },
      { title: 'Model, validate and route', code: '# main.py\nfrom fastapi import FastAPI, HTTPException\nfrom pydantic import BaseModel, Field\n\napp = FastAPI()\nORDERS: dict[int, "Order"] = {}\n\nclass OrderIn(BaseModel):\n    item: str = Field(min_length=1)\n    quantity: int = Field(gt=0, le=100)\n\nclass Order(OrderIn):\n    id: int\n\n@app.post("/orders", status_code=201)\ndef create(order: OrderIn) -> Order:\n    new = Order(id=len(ORDERS) + 1, **order.model_dump())\n    ORDERS[new.id] = new\n    return new\n\n@app.get("/orders/{order_id}")\ndef read(order_id: int) -> Order:\n    if order_id not in ORDERS:\n        raise HTTPException(status_code=404, detail="Order not found")\n    return ORDERS[order_id]' },
      { title: 'Run it and open the docs', code: 'uv run fastapi dev main.py\n# http://127.0.0.1:8000/docs  (interactive OpenAPI docs)' },
      { title: 'Test the API', code: '# test_main.py\nfrom fastapi.testclient import TestClient\nfrom main import app\n\nclient = TestClient(app)\n\ndef test_create_and_read():\n    created = client.post("/orders", json={"item": "pen", "quantity": 2})\n    assert created.status_code == 201\n    assert client.get(f"/orders/{created.json()[\'id\']}").json()["item"] == "pen"\n\ndef test_rejects_zero_quantity():\n    assert client.post("/orders", json={"item": "pen", "quantity": 0}).status_code == 422' },
      { title: 'Add a real database', text: 'Replace the dict with SQLAlchemy models, create the schema with Alembic, and inject the session with `Depends`.', code: 'uv run alembic init migrations\nuv run alembic revision --autogenerate -m "create orders"\nuv run alembic upgrade head' },
      { title: 'Or start with Django', code: 'uv add django\nuv run django-admin startproject shop .\nuv run python manage.py startapp orders\nuv run python manage.py makemigrations && uv run python manage.py migrate\nuv run python manage.py createsuperuser\nuv run python manage.py runserver' },
    ],
    commands: [
      ['uv run fastapi dev main.py', 'Dev server with reload.'],
      ['uv run fastapi run main.py', 'Production-style server.'],
      ['uv run alembic upgrade head / downgrade -1', 'Apply or roll back migrations.'],
      ['uv run python manage.py test', 'Django\'s test runner (or pytest-django).'],
      ['uv run python manage.py check --deploy', 'Django production settings check.'],
    ],
    libraries: [
      ['[FastAPI tutorial](https://fastapi.tiangolo.com/tutorial/)', 'Step-by-step official tutorial, including security and databases.'],
      ['[Django tutorial](https://docs.djangoproject.com/en/stable/intro/tutorial01/)', 'The official polls tutorial.'],
      ['[SQLAlchemy ORM quick start](https://docs.sqlalchemy.org/en/20/orm/quickstart.html)', 'Models and sessions.'],
      ['[Alembic tutorial](https://alembic.sqlalchemy.org/en/latest/tutorial.html)', 'Migrations.'],
    ],
    verify: [
      'Tests cover 2xx, 404, 422, and 401/403 for protected endpoints.',
      'The `/docs` page matches what clients expect.',
      'Migrations run on an empty database and on a copy of production data.',
    ],
    rootCause: [
      '422 errors: read the `detail` list in the response; it names the field and the rule that failed.',
      'Slow endpoint: log SQL (`echo=True` in SQLAlchemy, or Django Debug Toolbar) and look for the same query repeated per row (N+1).',
    ],
    explain: [
      'Where does validation happen in FastAPI, and what status code does a validation failure return?',
      'Why use migrations instead of creating tables by hand?',
      'When would you choose Django over FastAPI?',
    ],
    workshop: {
      title: 'Orders API from zero to tested',
      duration: '2-3 hours',
      goal: 'Build a real CRUD API with a database, migrations and tests.',
      prerequisites: ['Python essentials module', 'Docker (for PostgreSQL)'],
      steps: [
        { title: 'Start PostgreSQL', code: 'docker run -d --name pg -e POSTGRES_PASSWORD=dev -p 5432:5432 postgres:17' },
        { title: 'Build the API', text: 'Follow the guide; then move storage to SQLAlchemy with `DATABASE_URL` read from the environment.' },
        { title: 'Migrations', text: 'Create the first Alembic migration; add a `status` column with a second migration.' },
        { title: 'Tests', text: 'Use a separate test database and a fixture that overrides the session dependency.' },
        { title: 'Break it', text: 'Remove the `gt=0` rule and post a negative quantity. Which test catches it? If none, write one.' },
      ],
      checkpoints: ['CRUD works through `/docs`', 'Two migrations apply cleanly', 'Tests pass on a fresh database'],
      stretch: ['Add JWT authentication so users only see their own orders, with tests for 401 and 403.'],
    },
  },
};
