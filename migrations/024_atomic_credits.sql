-- Atomic credit spend, refund and grant.
--
-- Every route used to read the balance, do the paid work, then write
-- "old balance - cost" back. Two requests running at the same time both passed
-- the check, both did the work, and the second write overwrote the first, so
-- the user paid once for two renders. Refunds and pack purchases had the same
-- read-then-write shape and could erase a concurrent spend.
--
-- These functions lock the user's row and change it in one statement, so
-- concurrent calls queue up instead of overwriting each other. Routes now charge
-- BEFORE the paid work and refund if it fails.
--
-- Run in the Supabase SQL editor (or psql) BEFORE deploying the code that calls
-- them. Without these functions every paid route refuses to run. Safe to re-run.

-- Take credits: monthly credits first, then pack credits. Refuses (raises
-- 'insufficient_credits') if the balance is too low. pack_spent says how much
-- came out of the pack pool, so a refund can put it back there.
CREATE OR REPLACE FUNCTION spend_credits(p_user_id uuid, p_amount integer)
RETURNS TABLE (new_balance integer, new_pack_credits integer, pack_spent integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_balance integer;
  v_pack    integer;
  v_monthly integer;
  v_from_pack integer := 0;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'spend_credits: amount must be positive';
  END IF;

  -- Row lock: a concurrent call for the same user waits here.
  SELECT balance, COALESCE(pack_credits, 0) INTO v_balance, v_pack
  FROM user_credits WHERE user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'insufficient_credits: balance=0 needed=%', p_amount;
  END IF;
  IF v_balance < p_amount THEN
    RAISE EXCEPTION 'insufficient_credits: balance=% needed=%', v_balance, p_amount;
  END IF;

  v_monthly := v_balance - v_pack;
  IF p_amount > v_monthly THEN
    v_from_pack := LEAST(v_pack, p_amount - GREATEST(0, v_monthly));
  END IF;

  UPDATE user_credits
     SET balance = v_balance - p_amount,
         pack_credits = v_pack - v_from_pack,
         updated_at = now()
   WHERE user_id = p_user_id;

  RETURN QUERY SELECT v_balance - p_amount, v_pack - v_from_pack, v_from_pack;
END;
$$;

-- Give credits: refunds and purchases. p_pack_amount of p_amount goes to the
-- pack pool (purchased packs, or the pack share of a refunded spend); the rest
-- is monthly credit.
CREATE OR REPLACE FUNCTION add_credits(p_user_id uuid, p_amount integer, p_pack_amount integer DEFAULT 0)
RETURNS TABLE (new_balance integer, new_pack_credits integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'add_credits: amount must be positive';
  END IF;
  IF p_pack_amount IS NULL OR p_pack_amount < 0 OR p_pack_amount > p_amount THEN
    RAISE EXCEPTION 'add_credits: pack amount must be between 0 and amount';
  END IF;

  RETURN QUERY
  UPDATE user_credits
     SET balance = balance + p_amount,
         pack_credits = COALESCE(pack_credits, 0) + p_pack_amount,
         updated_at = now()
   WHERE user_id = p_user_id
  RETURNING balance, pack_credits;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'add_credits: no credits row for user';
  END IF;
END;
$$;

-- Server only. These take any user id, so a signed-in browser must never be
-- able to call them directly.
REVOKE ALL ON FUNCTION spend_credits(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION add_credits(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION spend_credits(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION add_credits(uuid, integer, integer) TO service_role;

-- The older deduct_credits_atomic (supabase/migrations/2026_08_19_launch_hardening.sql)
-- was granted to `authenticated`. It is SECURITY DEFINER and takes any user id,
-- so any signed-in user could drain anyone's credits through the public API.
-- Nothing calls it any more.
DO $$
BEGIN
  IF to_regprocedure('deduct_credits_atomic(uuid, integer)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION deduct_credits_atomic(uuid, integer) FROM PUBLIC, anon, authenticated;
  END IF;
END $$;
