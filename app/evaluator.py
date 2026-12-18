import json
from typing import Optional

from app.models import TestCase


def evaluate_output(
    raw_output: str, latency_ms: int, case: TestCase
) -> tuple[bool, Optional[str]]:
    failures: list[str] = []
    parsed_json: object | None = None
    json_parse_succeeded = False

    if case.must_be_json or case.required_json_keys is not None:
        try:
            parsed_json = json.loads(raw_output.strip())
            json_parse_succeeded = True
        except json.JSONDecodeError:
            failures.append("Invalid JSON output")

    if case.required_json_keys:
        expected_keys = [
            key.strip()
            for key in case.required_json_keys.split(",")
            if key.strip()
        ]
        if json_parse_succeeded:
            if not isinstance(parsed_json, dict):
                failures.append("Expected JSON object (dict) for required keys")
            else:
                missing = [key for key in expected_keys if key not in parsed_json]
                if missing:
                    failures.append(f"Missing JSON keys: {', '.join(missing)}")

    if case.must_contain and case.must_contain.lower() not in raw_output.lower():
        failures.append(f"Missing keyword: '{case.must_contain}'")

    if case.max_latency_ms is not None and case.max_latency_ms > 0:
        if latency_ms > case.max_latency_ms:
            failures.append(
                f"Latency {latency_ms}ms exceeded SLA {case.max_latency_ms}ms"
            )

    return len(failures) == 0, "; ".join(failures) if failures else None
