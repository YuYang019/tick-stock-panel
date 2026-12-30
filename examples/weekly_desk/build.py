"""Build the paired JS + Python package without modifications to the host."""

import argparse
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

BASE = Path(__file__).parent


def page():
    parts = [
        (BASE / f"{name}.js").read_text(encoding="utf-8")
        for name in (
            "phase",
            "decisions",
            "swing",
            "discovery",
            "changes",
            "lead",
            "risk",
            "rules",
            "advice",
            "trade-panel",
            "alerts",
            "portfolio",
            "portfolio.css",
            "book",
            "holdings",
            "watch-research",
            "hub",
            "candles",
            "relative",
            "review",
            "layout",
            "reading",
            "study",
            "carry",
            "carry.css",
            "comparison",
            "cohort",
            "participation",
            "screening",
            "focus",
            "focus.css",
            "quality",
            "mainlines",
            "market-cycle",
            "market-cycle.css",
            "line-evidence",
            "line-evidence.css",
            "pulse",
            "pulse-evidence",
            "pulse-panel",
            "pulse-nav",
            "pulse.css",
            "line-board",
            "line-board.css",
            "line-track",
            "line-panel",
            "line-panel.css",
            "line-navigation",
            "recap",
            "midweek",
            "momentum",
            "journey",
            "patterns",
            "leader-trail",
            "viewer",
            "viewer-read",
            "viewer.css",
            "narrative",
            "mainline-report",
            "mainline-study",
            "mainline-study.css",
            "deep_research",
            "deep_research.css",
            "lifecycle",
            "weekly-focus",
            "weekly-focus-view",
            "workbench",
            "workbench.css",
            "shortlist",
            "shortlist.css",
            "trials",
            "validation",
            "priority",
            "insights",
            "ledger",
            "diagnosis",
            "research",
            "desk-style",
            "desk",
        )
    ]
    main = (BASE / "weekly_desk.js").read_text(encoding="utf-8")
    # Extend the standalone watchlist page without rewriting its source.
    return "\n".join([main, *parts])


def build(dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(dest, "w", ZIP_DEFLATED) as z:
        for path in (
            "extension.yaml",
            "backend/__init__.py",
            "backend/extension.py",
            "backend/agent.py",
            "backend/research_task.py",
            "backend/industries.py",
            "backend/narrative.py",
            "backend/research_archive.py",
            "backend/mainline_context.py",
            "backend/mainline_archive.py",
            "backend/waves.py",
            "backend/strength.py",
            "backend/shift.py",
            "backend/lifecycle.py",
            "backend/journey.py",
            "backend/daily_repair.py",
            "backend/patterns.py",
            "backend/priority_snapshot.py",
            "backend/participation.py",
            "backend/review_decision.py",
            "backend/portfolio_risk.py",
            "backend/validation_data.py",
            "backend/validation_engine.py",
            "backend/validation.py",
            "backend/fragility.py",
            "backend/evidence.py",
            "backend/structure.py",
            "backend/motion.py",
            "backend/scores.py",
            "backend/daily_watch.py",
            "backend/momentum.py",
            "backend/attribution.py",
            "backend/advice.py",
            "backend/market.py",
            "backend/swing.py",
            "backend/trend_context.py",
            "backend/review.py",
            "backend/phase.py",
            "backend/reading.py",
            "backend/reading_lab.py",
            "backend/study_evidence.py",
            "backend/trialbook.py",
            "backend/continuity.py",
            "backend/quality.py",
            "backend/mainlines.py",
            "backend/market_cycle.py",
            "backend/line_industry.py",
            "backend/line_cycle.py",
            "backend/line_review.py",
            "backend/line_signals.py",
            "backend/line_log.py",
            "backend/line_scope.py",
            "backend/line_pulse.py",
            "backend/line_participation.py",
            "backend/leader_trail.py",
            "backend/risk.py",
            "backend/changes.py",
            "backend/history.py",
            "backend/lead.py",
            "backend/rotation.py",
            "backend/stock_lead.py",
        ):
            z.write(BASE / path, path)
        for module in sorted((BASE / "backend/chan_core").rglob("*.py")):
            z.write(module, module.relative_to(BASE).as_posix())
        z.writestr("frontend/extension.mjs", page())


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("output", type=Path)
    build(p.parse_args().output)
