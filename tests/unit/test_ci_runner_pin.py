"""D24: the test workflow pins its runner labels.

`ubuntu-latest` is a label GitHub moves on its own schedule. The `visual` job
resolves system font packages through `playwright install --with-deps`, and the
names it asks for change between Ubuntu releases: when the label lands on a
newer image that step fails for a reason unrelated to this repository, and
because `release.yml` calls this workflow the red gate stops a publication
before the build starts (debt D24).

This guard fails the suite the day a runner label drifts back to a moving one,
so the pin cannot be undone by accident in a routine workflow edit.
"""

import pathlib

import yaml

WORKFLOW = (
    pathlib.Path(__file__).resolve().parents[2] / ".github" / "workflows" / "tests.yml"
)


def test_tests_workflow_pins_runner_labels():
    jobs = yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))["jobs"]
    assert jobs, "tests.yml declares no jobs"

    for name, job in jobs.items():
        runs_on = job.get("runs-on")
        assert isinstance(runs_on, str), f"{name} has no explicit runner label"
        assert "latest" not in runs_on, (
            f"{name} runs on the moving label {runs_on!r}; pin the image instead"
        )
