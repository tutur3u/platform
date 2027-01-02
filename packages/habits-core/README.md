# Habit rules

What a day, a week and the garden of a habit are worth, the same in every app.
There is one file without imports, so that the phone app, the Mac app and the
website can each load it as it is.

- **Plan:** the goal, days off and weekly goal that applied on a day. A change
  counts from its first day and never reaches back.
- **Garden:** points, levels, what joins at which level, and how far a plant has
  grown. Points are counted from the entries and never stored.
- **Server:** `readPlan` and `planFields` translate between a habit and the
  `weekly_days`, `rest_days` and `plan_history` of the habit routes.

Days are written as `YYYY-MM-DD` in the person's own calendar. A habit's totals
are a map from a day to what was logged on it.
