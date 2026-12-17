from app.custom_rule_schema import validate_rule
from app.custom_rule_cli import matches


def valid_rule():
    return {
        "id": "avoid-tx-origin",
        "name": "Avoid tx.origin",
        "description": "Do not use tx.origin as an authorization check.",
        "category": "access-control",
        "severity": "high",
        "confidence": "high",
        "match": {"type": "member_access", "base": "tx", "member": "origin"}
    }


def test_valid_member_access_rule_is_normalized():
    assert validate_rule(valid_rule())["match"] == {
        "type": "member_access", "base": "tx", "member": "origin"
    }


def test_valid_function_call_rule_is_normalized():
    rule = valid_rule()
    rule["match"] = {"type": "function_call", "name": "delegatecall"}
    assert validate_rule(rule)["match"]["name"] == "delegatecall"


def test_rejects_arbitrary_regex_and_unknown_match_fields():
    rule = valid_rule()
    rule["match"]["regex"] = ".*"
    try:
        validate_rule(rule)
        assert False, "expected unsupported match field to fail"
    except ValueError as error:
        assert "unsupported fields" in str(error)


def test_rejects_invalid_rule_id():
    rule = valid_rule()
    rule["id"] = "../outside"
    try:
        validate_rule(rule)
        assert False, "expected invalid id to fail"
    except ValueError as error:
        assert "rule id" in str(error)


class Identifier:
    def __init__(self, name): self.name = name
    def __str__(self): return self.name


class MemberAccess:
    def __init__(self, expression, member_name):
        self.expression = expression
        self.member_name = member_name
    def __str__(self): return f"{self.expression}.{self.member_name}"


class CallExpression:
    def __init__(self, called): self.called = called
    def __str__(self): return f"{self.called}()"


class BinaryOperation:
    def __init__(self, expression_left, expression_right):
        self.expression_left = expression_left
        self.expression_right = expression_right


def test_matches_ast_member_access_not_source_text():
    expression = BinaryOperation(
        MemberAccess(Identifier("tx"), "origin"),
        Identifier("owner")
    )
    assert matches(expression, validate_rule(valid_rule()))


def test_matches_ast_function_call():
    rule = valid_rule()
    rule["match"] = {"type": "function_call", "name": "delegatecall"}
    expression = CallExpression(MemberAccess(Identifier("target"), "delegatecall"))
    assert matches(expression, validate_rule(rule))


def test_valid_function_visibility_rule_is_normalized():
    rule = valid_rule()
    rule["match"] = {"type": "function_visibility", "visibility": "external"}
    assert validate_rule(rule)["match"] == {"type": "function_visibility", "visibility": "external"}


def test_valid_modifier_usage_rule_is_normalized():
    rule = valid_rule()
    rule["match"] = {"type": "modifier_usage", "name": "onlyOwner"}
    assert validate_rule(rule)["match"] == {"type": "modifier_usage", "name": "onlyOwner"}


def test_rejects_invalid_function_visibility():
    rule = valid_rule()
    rule["match"] = {"type": "function_visibility", "visibility": "unknown"}
    try:
        validate_rule(rule)
        assert False, "expected invalid visibility to fail"
    except ValueError as error:
        assert "function_visibility" in str(error)


def test_valid_state_variable_visibility_rule_is_normalized():
    rule = valid_rule()
    rule["match"] = {"type": "state_variable_visibility", "visibility": "public"}
    assert validate_rule(rule)["match"] == {"type": "state_variable_visibility", "visibility": "public"}


def test_valid_state_variable_mutability_rule_is_normalized():
    rule = valid_rule()
    rule["match"] = {"type": "state_variable_mutability", "mutability": "immutable"}
    assert validate_rule(rule)["match"] == {"type": "state_variable_mutability", "mutability": "immutable"}


def test_rejects_invalid_state_variable_mutability():
    rule = valid_rule()
    rule["match"] = {"type": "state_variable_mutability", "mutability": "writeable"}
    try:
        validate_rule(rule)
        assert False, "expected invalid mutability to fail"
    except ValueError as error:
        assert "state_variable_mutability" in str(error)
