@router.post("/code/{item_id}/run")
def code_run(
    item_id: str,
    body: CodeRunIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    """Runs code using the hosted judge and records the attempt."""

    from app.coding import load_problems, run_code

    problem = load_problems().get(item_id)

    if problem is None:
        raise HTTPException(status_code=404, detail="Problem not found")

    result = run_code(problem, body.code, body.language)

    correct = result.get("status") == "Accepted"

    record_attempt(
        db,
        user,
        "code",
        item_id,
        problem.get("title", ""),
        problem.get("difficulty", ""),
        correct
    )

    return result