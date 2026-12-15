"""Job search on the companion (user, 2026-12-15): code finds and filters the roles, a model only scores the few that pass.

feeds.py   public ATS job feeds (Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Workday): plain HTTP, no model
boards.py  SEEK, LinkedIn, I Work for NSW, APSJobs, read in a MidSentence Chrome profile through Playwright: no model
sites.py   employers' own careers sites: the job system behind them found by code; a list recipe learned once by a model
rules.py   title, location, agency and date rules, the role's key, a pre-score from the resume: no model
scoring.py the fit score and one-line reason, only for roles past the pre-score, a few per request
runner.py  one scan as a background job the page asks about
Each member's scan runs on their own companion with what their page sends; results go back through the page.
"""
