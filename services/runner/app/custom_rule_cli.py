import json
import sys
from pathlib import Path

from slither import Slither

from app.custom_rule_schema import validate_rule

EXPRESSION_CLASS_NAMES = {
    "MemberAccess", "CallExpression", "Identifier", "BinaryOperation",
    "UnaryOperation", "IndexAccess", "TupleExpression", "ConditionalExpression",
    "TypeConversion", "ElementaryTypeNameExpression", "NewExpression",
    "AssignmentOperation", "Literal", "TypeNameExpression"
}


def is_expression(value) -> bool:
    if value is None:
        return False
    return (
        type(value).__module__.startswith("slither.core.expressions")
        or type(value).__name__ in EXPRESSION_CLASS_NAMES
    )


def walk_expression(root):
    stack = [root]
    visited = set()
    while stack:
        current = stack.pop()
        if not is_expression(current) or id(current) in visited:
            continue
        visited.add(id(current))
        yield current
        try:
            values = vars(current).values()
        except TypeError:
            continue
        for value in values:
            if is_expression(value):
                stack.append(value)
            elif isinstance(value, (list, tuple)):
                stack.extend(item for item in value if is_expression(item))


def called_name(expression) -> str | None:
    called = getattr(expression, "called", None)
    if called is None:
        called = getattr(expression, "expression", None)
    if called is None:
        return None
    name = (
        getattr(called, "member_name", None)
        or getattr(called, "name", None)
        or getattr(called, "value", None)
    )
    if name:
        return str(name)
    return str(called).split(".")[-1].split("(")[0].strip()


def matches(expression, rule: dict, node=None, function=None) -> bool:
    match = rule["match"]
    if match["type"] == "function_visibility":
        return function is not None and getattr(function, "visibility", None) == match["visibility"]
    if match["type"] == "state_variable_visibility":
        return node is not None and getattr(node, "visibility", None) == match["visibility"]
    if match["type"] == "state_variable_mutability":
        if node is None:
            return False
        actual = "constant" if getattr(node, "is_constant", False) else (
            "immutable" if getattr(node, "is_immutable", False) else "mutable"
        )
        return actual == match["mutability"]
    if match["type"] == "modifier_usage":
        if function is None:
            return False
        for invocation in getattr(function, "modifiers", []) or []:
            modifier = getattr(invocation, "modifier", None)
            name = getattr(modifier, "name", None) or getattr(invocation, "name", None)
            if name is not None and str(name) == match["name"]:
                return True
        return False
    if match["type"] == "member_access":
        for item in walk_expression(expression):
            if type(item).__name__ != "MemberAccess":
                continue
            if getattr(item, "member_name", None) != match["member"]:
                continue
            base = getattr(item, "expression", None)
            if str(base).strip() == match["base"]:
                return True

        # Some Solidity constructs (notably require/assert) are lowered into
        # Slither IR before the expression tree is exposed on the CFG node.
        # Check the IR's typed variable reads as a second, exact-name source.
        expected = f"{match['base']}.{match['member']}"
        if node is not None:
            for variable in getattr(node, "variables_read", []) or []:
                if str(variable).strip() == expected:
                    return True
            for operation in getattr(node, "irs", []) or []:
                for variable in getattr(operation, "read", []) or []:
                    if str(variable).strip() == expected:
                        return True
        return False

    expected = match["name"]
    if any(
        type(item).__name__ == "CallExpression" and called_name(item) == expected
        for item in walk_expression(expression)
    ):
        return True
    if node is not None:
        return any(
            str(getattr(operation, "function", "")).split(".")[-1] == expected
            for operation in (getattr(node, "irs", []) or [])
        )
    return False


def source_location(node, root: Path) -> tuple[str, int | None, int | None]:
    mapping = getattr(node, "source_mapping", None)
    lines = getattr(mapping, "lines", None) or []
    filename = getattr(mapping, "filename", None)
    path = getattr(filename, "relative", None) or getattr(filename, "short", None)
    if not path:
        absolute = getattr(filename, "absolute", None)
        if absolute:
            try:
                path = str(Path(absolute).resolve().relative_to(root))
            except ValueError:
                path = Path(absolute).name
    line = lines[0] if lines else None
    end_line = lines[-1] if lines else line
    return str(path or ""), line, end_line


def solidity_source_files(project_root: Path) -> list[Path]:
    return sorted(
        path for path in project_root.rglob("*.sol")
        if path.is_file() and not any(part.startswith(".") for part in path.relative_to(project_root).parts)
    )


def run(project_root: Path, rules: list[dict]) -> list[dict]:
    normalized_rules = [validate_rule(rule) for rule in rules]
    targets = solidity_source_files(project_root)
    if not targets:
        raise ValueError("No Solidity source files were provided.")

    findings = []
    seen = set()
    for target in targets:
        # Slither's Python API expects a Solidity file or a recognized framework
        # project, not an arbitrary directory containing source files.
        slither = Slither(str(target))
        contracts = getattr(slither, "contracts_derived", None) or slither.contracts
        for contract in contracts:
            state_variables = getattr(contract, "state_variables_declared", None) or getattr(contract, "state_variables", [])
            for variable in state_variables:
                for rule in normalized_rules:
                    if rule["match"]["type"] not in {"state_variable_visibility", "state_variable_mutability"}:
                        continue
                    if not matches(None, rule, node=variable):
                        continue
                    file_path, line, end_line = source_location(variable, project_root)
                    key = (rule["id"], contract.name, variable.name, file_path, line)
                    if key in seen:
                        continue
                    seen.add(key)
                    actual_mutability = "constant" if getattr(variable, "is_constant", False) else (
                        "immutable" if getattr(variable, "is_immutable", False) else "mutable"
                    )
                    findings.append({
                        "engine": "custom-rules", "ruleId": rule["id"], "category": rule["category"],
                        "title": rule["name"], "description": rule["description"],
                        "severity": rule["severity"], "confidence": rule["confidence"],
                        "file": file_path, "line": line, "endLine": end_line,
                        "evidence": f"{variable.visibility} {actual_mutability} state variable {contract.name}.{variable.name}",
                        "raw": {"contract": contract.name, "state_variable": variable.name, "match": rule["match"]}
                    })
            functions = getattr(contract, "functions_declared", None) or contract.functions
            for function in functions:
                for rule in normalized_rules:
                    if rule["match"]["type"] not in {"function_visibility", "modifier_usage"}:
                        continue
                    if not matches(None, rule, function=function):
                        continue
                    file_path, line, end_line = source_location(function, project_root)
                    key = (rule["id"], contract.name, function.name, file_path, line)
                    if key in seen:
                        continue
                    seen.add(key)
                    findings.append({
                        "engine": "custom-rules", "ruleId": rule["id"], "category": rule["category"],
                        "title": rule["name"], "description": rule["description"],
                        "severity": rule["severity"], "confidence": rule["confidence"],
                        "file": file_path, "line": line, "endLine": end_line,
                        "evidence": f"{function.visibility} function {contract.name}.{function.name}",
                        "raw": {"contract": contract.name, "function": function.name, "match": rule["match"]}
                    })
                for node in function.nodes:
                    expression = getattr(node, "expression", None)
                    if expression is None and not getattr(node, "irs", None):
                        continue
                    for rule in normalized_rules:
                        if rule["match"]["type"] in {"function_visibility", "modifier_usage", "state_variable_visibility", "state_variable_mutability"}:
                            continue
                        if not matches(expression, rule, node):
                            continue
                        file_path, line, end_line = source_location(node, project_root)
                        key = (rule["id"], contract.name, function.name, file_path, line)
                        if key in seen:
                            continue
                        seen.add(key)
                        findings.append({
                            "engine": "custom-rules",
                            "ruleId": rule["id"],
                            "category": rule["category"],
                            "title": rule["name"],
                            "description": rule["description"],
                            "severity": rule["severity"],
                            "confidence": rule["confidence"],
                            "file": file_path,
                            "line": line,
                            "endLine": end_line,
                            "evidence": str(expression)[:4000],
                            "raw": {
                                "contract": contract.name,
                                "function": function.name,
                                "match": rule["match"]
                            }
                        })
    return findings


def main():
    root = Path(sys.argv[1]).resolve()
    rules_path = Path(sys.argv[2]).resolve()
    rules = json.loads(rules_path.read_text(encoding="utf-8"))
    findings = run(root, rules)
    print(json.dumps({"findings": findings}, ensure_ascii=False))


if __name__ == "__main__":
    main()
