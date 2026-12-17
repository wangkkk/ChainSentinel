from pathlib import Path
from types import SimpleNamespace

import app.custom_rule_cli as custom


def rule():
    return {
        "id": "custom.tx-origin",
        "name": "Avoid tx.origin",
        "description": "Do not use tx.origin for authorization.",
        "category": "access-control",
        "severity": "high",
        "confidence": "high",
        "match": {"type": "member_access", "base": "tx", "member": "origin"},
    }


def test_solidity_source_files_finds_all_solidity_files_and_ignores_hidden(tmp_path):
    (tmp_path / "src").mkdir()
    (tmp_path / ".cache").mkdir()
    (tmp_path / "src" / "Vault.sol").write_text("contract Vault {}")
    (tmp_path / "src" / "Token.sol").write_text("contract Token {}")
    (tmp_path / ".cache" / "Generated.sol").write_text("contract Generated {}")
    assert [path.name for path in custom.solidity_source_files(tmp_path)] == ["Token.sol", "Vault.sol"]


def test_run_analyzes_each_solidity_file_and_deduplicates_findings(monkeypatch, tmp_path):
    source = tmp_path / "src" / "Vault.sol"
    source.parent.mkdir()
    source.write_text("contract Vault {}")
    second = tmp_path / "src" / "Other.sol"
    second.write_text("contract Other {}")

    class Identifier:
        def __str__(self):
            return "tx"

    class MemberAccess:
        member_name = "origin"
        expression = Identifier()

        def __str__(self):
            return "tx.origin"

    filename = SimpleNamespace(relative="src/Vault.sol", short="Vault.sol", absolute=str(source))
    node = SimpleNamespace(expression=MemberAccess(), source_mapping=SimpleNamespace(lines=[12], filename=filename))
    function = SimpleNamespace(name="withdraw", nodes=[node])
    contract = SimpleNamespace(name="Vault", functions_declared=[function], functions=[function])
    fake_slither = SimpleNamespace(contracts_derived=[contract], contracts=[contract])
    targets = []

    def create_slither(target):
        targets.append(Path(target).name)
        return fake_slither

    monkeypatch.setattr(custom, "Slither", create_slither)
    findings = custom.run(tmp_path, [rule()])
    assert targets == ["Other.sol", "Vault.sol"]
    assert len(findings) == 1
    assert findings[0]["ruleId"] == "custom.tx-origin"
    assert findings[0]["file"] == "src/Vault.sol"
    assert findings[0]["line"] == 12


def test_run_rejects_workspace_without_solidity_files(tmp_path):
    import pytest

    with pytest.raises(ValueError, match="No Solidity source files"):
        custom.run(tmp_path, [rule()])


def test_member_access_rule_falls_back_to_typed_ir_variable_reads():
    fake_node = SimpleNamespace(
        variables_read=["tx.origin", "owner"],
        irs=[]
    )
    assert custom.matches(None, rule(), fake_node)


def test_run_matches_function_visibility_and_modifier_usage(monkeypatch, tmp_path):
    source = tmp_path / "src" / "Vault.sol"
    source.parent.mkdir()
    source.write_text("contract Vault {}")
    filename = SimpleNamespace(relative="src/Vault.sol", short="Vault.sol", absolute=str(source))
    mapping = SimpleNamespace(lines=[8, 10], filename=filename)
    function = SimpleNamespace(
        name="withdraw", visibility="external", modifiers=[
            SimpleNamespace(modifier=SimpleNamespace(name="onlyOwner"))
        ], nodes=[], source_mapping=mapping
    )
    contract = SimpleNamespace(name="Vault", functions_declared=[function], functions=[function])
    monkeypatch.setattr(custom, "Slither", lambda target: SimpleNamespace(contracts_derived=[contract], contracts=[contract]))
    visibility = rule()
    visibility["id"] = "custom.external-entry"
    visibility["match"] = {"type": "function_visibility", "visibility": "external"}
    modifier = rule()
    modifier["id"] = "custom.only-owner"
    modifier["match"] = {"type": "modifier_usage", "name": "onlyOwner"}
    findings = custom.run(tmp_path, [visibility, modifier])
    assert {finding["ruleId"] for finding in findings} == {"custom.external-entry", "custom.only-owner"}
    assert all(finding["line"] == 8 for finding in findings)


def test_state_variable_rules_match_visibility_and_mutability():
    visibility_rule = {
        **rule(), "match": {"type": "state_variable_visibility", "visibility": "public"}
    }
    mutability_rule = {
        **rule(), "match": {"type": "state_variable_mutability", "mutability": "immutable"}
    }
    variable = SimpleNamespace(visibility="public", is_constant=False, is_immutable=True)
    assert custom.matches(None, custom.validate_rule(visibility_rule), node=variable)
    assert custom.matches(None, custom.validate_rule(mutability_rule), node=variable)
    variable.is_immutable = False
    assert not custom.matches(None, custom.validate_rule(mutability_rule), node=variable)


def test_run_emits_state_variable_visibility_and_mutability_findings(monkeypatch, tmp_path):
    source = tmp_path / "src" / "Vault.sol"
    source.parent.mkdir()
    source.write_text("contract Vault {}")
    filename = SimpleNamespace(relative="src/Vault.sol", short="Vault.sol", absolute=str(source))
    variable = SimpleNamespace(
        name="admin", visibility="public", is_constant=False, is_immutable=False,
        source_mapping=SimpleNamespace(lines=[8], filename=filename)
    )
    contract = SimpleNamespace(
        name="Vault", state_variables_declared=[variable], state_variables=[variable],
        functions_declared=[], functions=[]
    )
    monkeypatch.setattr(custom, "Slither", lambda _target: SimpleNamespace(contracts_derived=[contract], contracts=[contract]))
    visibility_rule = {**rule(), "id": "public-admin", "match": {"type": "state_variable_visibility", "visibility": "public"}}
    mutable_rule = {**rule(), "id": "mutable-admin", "match": {"type": "state_variable_mutability", "mutability": "mutable"}}
    findings = custom.run(tmp_path, [visibility_rule, mutable_rule])
    assert {item["ruleId"] for item in findings} == {"public-admin", "mutable-admin"}
    assert all(item["file"] == "src/Vault.sol" and item["line"] == 8 for item in findings)
