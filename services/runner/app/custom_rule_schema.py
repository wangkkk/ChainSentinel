import re

RULE_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{1,119}$")
IDENTIFIER_PATTERN = re.compile(r"^[A-Za-z_$][A-Za-z0-9_$]{0,79}$")
SEVERITIES = {"critical", "high", "medium", "low", "informational"}
CONFIDENCES = {"high", "medium", "low"}
MATCH_KEYS = {
    "member_access": {"type", "base", "member"},
    "function_call": {"type", "name"},
}


def validate_rule(rule: dict) -> dict:
    if not isinstance(rule, dict):
        raise ValueError("rule must be an object")
    rule_id = str(rule.get("id", ""))
    if not RULE_ID_PATTERN.fullmatch(rule_id):
        raise ValueError("rule id must be 2-120 lowercase letters, digits, dots, underscores or hyphens")
    name = str(rule.get("name", "")).strip()
    description = str(rule.get("description", "")).strip()
    category = str(rule.get("category", "other")).strip().lower()
    severity = str(rule.get("severity", "medium")).lower()
    confidence = str(rule.get("confidence", "medium")).lower()
    if not name or len(name) > 180:
        raise ValueError("rule name is required and must be at most 180 characters")
    if not description or len(description) > 8000:
        raise ValueError("rule description is required and must be at most 8000 characters")
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", category):
        raise ValueError("invalid rule category")
    if severity not in SEVERITIES:
        raise ValueError("invalid rule severity")
    if confidence not in CONFIDENCES:
        raise ValueError("invalid rule confidence")
    match = rule.get("match")
    if not isinstance(match, dict):
        raise ValueError("rule match must be an object")
    kind = match.get("type")
    if kind not in MATCH_KEYS:
        raise ValueError("match type must be member_access or function_call")
    if set(match) - MATCH_KEYS[kind]:
        raise ValueError("rule match contains unsupported fields")
    normalized_match = {"type": kind}
    if kind == "member_access":
        base, member = str(match.get("base", "")), str(match.get("member", ""))
        if not IDENTIFIER_PATTERN.fullmatch(base) or not IDENTIFIER_PATTERN.fullmatch(member):
            raise ValueError("member_access requires valid base and member identifiers")
        normalized_match.update({"base": base, "member": member})
    else:
        function_name = str(match.get("name", ""))
        if not IDENTIFIER_PATTERN.fullmatch(function_name):
            raise ValueError("function_call requires a valid function name")
        normalized_match["name"] = function_name
    return {
        "id": rule_id, "name": name, "description": description,
        "category": category, "severity": severity, "confidence": confidence,
        "match": normalized_match
    }
