import pytest


@pytest.fixture(autouse=True)
def _careers_sites_file(tmp_path, monkeypatch):
    """Tests never write the repository's config/careers_sites.json (jobsearch/recipes.py)."""
    from midsentence.jobsearch import recipes
    monkeypatch.setattr(recipes, "FILE", tmp_path / "careers_sites.json")
