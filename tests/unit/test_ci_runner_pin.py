"""D24: the test workflow pins its runner labels.

`ubuntu-latest` is a label GitHub moves on its own schedule. The `visual` job
resolves system font packages through `playwright install --with-deps`, and the
names it asks for change between Ubuntu releases: when the label lands on a
newer image that step fails for a reason unrelated to this repository, and
because `release.yml` calls this workflow the red gate stops a publication
before the build starts (debt D24).

This guard fails the suite the day a runner label drifts away from the exact
pinned image, or the day a job is added, removed or renamed without the guard
being updated on purpose. A substring test ("does the label contain `latest`?")
is not enough: it accepts `ubuntu-20.04` or `macos-14`, both of which are wrong
for a different reason.
"""

import pathlib

import pytest
import yaml

WORKFLOW = (
    pathlib.Path(__file__).resolve().parents[2] / ".github" / "workflows" / "tests.yml"
)

# The jobs this workflow is expected to define, each with the exact runner image
# it must pin. Adding, removing or renaming a job fails the guard on purpose:
# the guard is updated deliberately, never by silent drift.
PINNED_RUNNERS = {
    "backend": "ubuntu-24.04",
    "web": "ubuntu-24.04",
    "visual": "ubuntu-24.04",
}


def assert_runner_pins(jobs: dict) -> None:
    """Every job in *jobs* must declare exactly the image ``PINNED_RUNNERS`` names.

    Every failure names the job and the expected image, so a drifted label is
    fixed from the message alone instead of a bool comparison with no context.
    """
    for name, expected in PINNED_RUNNERS.items():
        assert name in jobs, f"tests.yml is missing the {name!r} job"
        runs_on = jobs[name].get("runs-on")
        assert runs_on == expected, (
            f"{name} must run on the pinned image {expected!r}, not {runs_on!r}"
        )

    unexpected = sorted(set(jobs) - set(PINNED_RUNNERS))
    assert not unexpected, (
        f"tests.yml declares jobs this guard does not pin: {unexpected}; "
        "add each to PINNED_RUNNERS with the image it should pin"
    )


def test_tests_workflow_pins_runner_labels():
    jobs = yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))["jobs"]
    assert jobs, "tests.yml declares no jobs"

    assert_runner_pins(jobs)


# The guard's own teeth: a drifted label and an unlisted job must both be
# rejected, the first naming the job and the expected image. These feed the
# checker a fixture instead of the real workflow, so they stay meaningful even
# while the checked-in workflow is correctly pinned.
def test_runner_guard_rejects_a_drifted_label():
    jobs = {
        "backend": {"runs-on": "ubuntu-24.04"},
        "web": {"runs-on": "ubuntu-latest"},
        "visual": {"runs-on": "ubuntu-24.04"},
    }
    with pytest.raises(AssertionError, match=r"web.*ubuntu-24\.04"):
        assert_runner_pins(jobs)


def test_runner_guard_rejects_a_pinned_but_wrong_image():
    jobs = {
        "backend": {"runs-on": "ubuntu-24.04"},
        "web": {"runs-on": "ubuntu-24.04"},
        "visual": {"runs-on": "ubuntu-20.04"},
    }
    with pytest.raises(AssertionError, match=r"visual.*ubuntu-24\.04"):
        assert_runner_pins(jobs)


def test_runner_guard_rejects_an_unlisted_job():
    jobs = {name: {"runs-on": image} for name, image in PINNED_RUNNERS.items()}
    jobs["lint"] = {"runs-on": "ubuntu-24.04"}
    with pytest.raises(AssertionError, match="lint"):
        assert_runner_pins(jobs)
