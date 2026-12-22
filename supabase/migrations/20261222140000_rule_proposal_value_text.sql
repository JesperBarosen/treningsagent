-- The exact piece of the quote that holds a rule proposal's number ("N to M%"),
-- as the coach named it and the backend checked it (backend/rule_proposals.py,
-- value_span). The app marks that piece in the quote. It can't be worked out
-- again from the quote and the value: the same number can stand there twice,
-- or name a week. Null for older rows and for a proposal without it: the app
-- then marks the first place that holds the number, as before.

alter table public.rule_proposals
    add column value_text text
    constraint rule_proposals_value_text_check
    check (char_length(value_text) between 1 and 60 and position(value_text in quote) > 0);

-- Set once, with the rest of the proposal; select is already granted on the
-- whole table, and no update: a proposal can't change after it is made.
grant insert (value_text) on public.rule_proposals to authenticated;
