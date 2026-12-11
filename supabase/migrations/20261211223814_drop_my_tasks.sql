-- The "My Tasks" feature was removed from the app; nothing else uses these.
drop view if exists public.my_tasks_with_streaks;
drop table if exists public.my_task_badges;
drop table if exists public.my_task_streaks;
drop table if exists public.my_task_completions;
drop table if exists public.my_tasks;
