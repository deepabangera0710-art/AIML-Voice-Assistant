"""Conversational state machine for the VTU 2022 Voice-Based SGPA Calculator."""

from dataclasses import dataclass, field
import re
import threading

from backend.sgpa.grading_system import convert_marks_to_grade
from backend.sgpa.sgpa_calculator import calculate_sgpa
from backend.sgpa.subject_database import (
    SubjectSpec,
    get_available_semesters,
    get_semester_catalog,
    match_optional_subject,
)

_ORDINAL_SEM_WORDS: dict[str, int] = {
    "first": 1, "1st": 1, "one": 1, "1": 1,
    "second": 2, "2nd": 2, "two": 2, "2": 2,
    "third": 3, "3rd": 3, "three": 3, "3": 3,
    "fourth": 4, "4th": 4, "four": 4, "4": 4,
    "fifth": 5, "5th": 5, "five": 5, "5": 5,
    "sixth": 6, "6th": 6, "six": 6, "6": 6,
    "seventh": 7, "7th": 7, "seven": 7, "7": 7,
    "eighth": 8, "8th": 8, "eight": 8, "8": 8,
}

_UNITS = {
    "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4,
    "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9,
    "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13,
    "fourteen": 14, "fifteen": 15, "sixteen": 16, "seventeen": 17,
    "eighteen": 18, "nineteen": 19,
}
_TENS = {
    "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50,
    "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90,
}


@dataclass
class SGPASession:
    stage: str = "AWAITING_SEMESTER"  # AWAITING_SEMESTER | AWAITING_OPTIONAL | COLLECTING_MARKS | CONFIRMING_MARKS
    semester: int | None = None
    optional_subject: SubjectSpec | None = None
    subject_index: int = 0
    marks_by_code: dict[str, float] = field(default_factory=dict)
    cie_see_by_code: dict[str, tuple[float, float]] = field(default_factory=dict)


_SESSIONS: dict[str, SGPASession] = {}
_LOCK = threading.Lock()


def is_sgpa_definition_question(text: str) -> bool:
    """Return True when the user asks what SGPA is rather than requesting calculation."""
    q = text.lower().strip()
    return bool(
        re.search(r"\b(what is|explain|define|meaning of|formula for|how is)\b.{0,20}\b(sgpa|gpa)\b", q)
        and not re.search(r"\b(calculate|compute|find)\s+(my|the)?\s*(fifth|5th|\d+)?\s*(semester|sem)?\s*(sgpa|gpa)\b", q)
    )


def is_sgpa_start_intent(text: str) -> bool:
    """Detect whether the user wants to start the voice SGPA calculator."""
    q = text.lower().strip()
    if is_sgpa_definition_question(q):
        return False
    return bool(
        re.search(r"\b(calculate|compute|find|help me calculate|start)\b.{0,35}\b(sgpa|semester gpa|vtu gpa)\b", q)
        or re.search(r"\b(sgpa|semester gpa)\s+calculator\b", q)
    )


def _extract_semester(text: str) -> int | None:
    q = text.lower()
    for token, sem in _ORDINAL_SEM_WORDS.items():
        if re.search(rf"(?<!\w){re.escape(token)}(?!\w)", q):
            return sem
    return None


def _parse_number_words(text: str) -> float | None:
    """Parse simple English number words (0..100) when speech recognition outputs words."""
    q = re.sub(r"[-]", " ", text.lower())
    negative = bool(re.search(r"\b(minus|negative)\b", q))
    tokens = re.findall(r"[a-z]+", q)
    if "hundred" in tokens:
        idx = tokens.index("hundred")
        mult = _UNITS.get(tokens[idx - 1], 1) if idx > 0 else 1
        val = mult * 100
        return float(-val if negative else val)
    for i, tok in enumerate(tokens):
        if tok in _TENS:
            val = _TENS[tok]
            if i + 1 < len(tokens) and tokens[i + 1] in _UNITS and _UNITS[tokens[i + 1]] < 10:
                val += _UNITS[tokens[i + 1]]
            return float(-val if negative else val)
        if tok in _UNITS:
            return float(-_UNITS[tok] if negative else _UNITS[tok])
    return None


def _extract_marks(text: str) -> tuple[float | None, tuple[float, float] | None]:
    """Extract either (total_marks, None) or (cie+see, (cie, see)) from user utterance."""
    q = text.lower().strip()
    cie_match = re.search(r"\bcie\s*[:=]?\s*(-?\d+(?:\.\d+)?)\b", q)
    see_match = re.search(r"\bsee\s*[:=]?\s*(-?\d+(?:\.\d+)?)\b", q)
    if cie_match and see_match:
        cie = float(cie_match.group(1))
        see = float(see_match.group(1))
        return round(cie + see, 2), (cie, see)

    nums = re.findall(r"-?\d+(?:\.\d+)?", q)
    if len(nums) == 1:
        val = float(nums[0])
        if re.search(rf"\bminus\s+{re.escape(nums[0])}\b", q) and val > 0:
            val = -val
        return val, None
    if len(nums) == 2 and re.search(r"\b(and|plus|\+)\b", q):
        cie, see = float(nums[0]), float(nums[1])
        return round(cie + see, 2), (cie, see)

    word_val = _parse_number_words(q)
    if word_val is not None:
        return word_val, None
    return None, None


def _match_subject_in_utterance(semester: int, text: str) -> SubjectSpec | None:
    cat = get_semester_catalog(semester)
    if not cat:
        return None
    q = text.lower()
    for subj in cat.compulsory_subjects:
        if subj.course_code.lower() in q or subj.subject_name.lower() in q:
            return subj
        for alias in subj.aliases:
            if re.search(rf"(?<!\w){re.escape(alias)}(?!\w)", q):
                return subj
    return None


def _format_subject_prompt(subj: SubjectSpec, is_first: bool = False) -> str:
    prefix = "Let's start with" if is_first else "Next is"
    return f"{prefix} {subj.subject_name}, course code {subj.course_code}. Please tell me your marks."


def _format_confirmation_summary(session: SGPASession) -> str:
    cat = get_semester_catalog(session.semester or 5)
    lines = ["Here are the marks I recorded:"]
    for subj in cat.compulsory_subjects:
        m = session.marks_by_code[subj.course_code]
        m_disp = int(m) if m == int(m) else m
        lines.append(f"- {subj.course_code} ({subj.subject_name}): {m_disp} marks")
    lines.append(
        "Please say 'confirm' to calculate your SGPA, or say 'change <subject> to <marks>' to correct any score."
    )
    return "\n".join(lines)


def _build_final_announcement(calc: dict) -> str:
    lines = [f"Your Semester {calc['semester']} SGPA calculation is complete!", "", "Here is your result:"]
    for row in calc["subjects"]:
        lines.append(
            f"{row['subject_name']} ({row['course_code']}): Grade {row['grade']}, {row['grade_points']} grade points."
        )
    if calc.get("optional_subject"):
        opt = calc["optional_subject"]
        lines.append(f"Your selected optional subject is {opt['subject_name']} ({opt['course_code']}, 0 credits).")
    lines.append(f"Your total semester credits are {calc['total_credits']}.")
    lines.append(f"Your calculated SGPA is {calc['sgpa']:.2f}.")
    if calc["sgpa"] >= 8.0:
        lines.append("Congratulations!")
    return "\n".join(lines)


def has_active_session(session_id: str) -> bool:
    with _LOCK:
        return session_id in _SESSIONS


def clear_session(session_id: str) -> None:
    with _LOCK:
        _SESSIONS.pop(session_id, None)


def handle_sgpa_turn(message: str, session_id: str = "default") -> dict:
    """Process one user utterance for the SGPA calculator.

    Returns {"handled": bool, "active": bool, "stage": str, "answer": str, "spoken_text": str, "result": dict | None}.
    """
    text = (message or "").strip()
    if not text:
        return {"handled": False, "active": has_active_session(session_id), "stage": "", "answer": "", "spoken_text": "", "result": None}

    q = text.lower()

    if is_sgpa_definition_question(text):
        msg = (
            "SGPA stands for Semester Grade Point Average. Under the VTU 2022 Scheme, "
            "it is calculated as the sum of (Subject Credits × Grade Points) divided by total applicable credits, "
            "excluding zero-credit optional subjects. If you'd like me to compute yours, just say 'Calculate my SGPA'."
        )
        return {"handled": True, "active": has_active_session(session_id), "stage": "INFO", "answer": msg, "spoken_text": msg, "result": None}

    with _LOCK:
        session = _SESSIONS.get(session_id)

        if session is None:
            if not is_sgpa_start_intent(text):
                return {"handled": False, "active": False, "stage": "", "answer": "", "spoken_text": "", "result": None}

            sem = _extract_semester(text)
            if sem is None:
                _SESSIONS[session_id] = SGPASession(stage="AWAITING_SEMESTER")
                msg = "Sure! I can help you calculate your SGPA. Which semester would you like to calculate?"
                return {"handled": True, "active": True, "stage": "AWAITING_SEMESTER", "answer": msg, "spoken_text": msg, "result": None}

            cat = get_semester_catalog(sem)
            if not cat or not cat.compulsory_subjects:
                avail = ", ".join(str(s) for s in get_available_semesters())
                _SESSIONS[session_id] = SGPASession(stage="AWAITING_SEMESTER")
                msg = f"Semester {sem} subjects are not configured yet. Currently available semester: {avail}. Which semester would you like to calculate?"
                return {"handled": True, "active": True, "stage": "AWAITING_SEMESTER", "answer": msg, "spoken_text": msg, "result": None}

            _SESSIONS[session_id] = SGPASession(stage="AWAITING_OPTIONAL", semester=sem)
            opt_names = ", ".join(o.subject_name.split(" (")[0] for o in cat.optional_subjects)
            msg = f"Great! I'll calculate your Semester {sem} SGPA. Before we begin, which optional subject did you select: {opt_names}?"
            return {"handled": True, "active": True, "stage": "AWAITING_OPTIONAL", "answer": msg, "spoken_text": msg, "result": None}

        # Active session controls: cancel / start again
        if re.search(r"\b(cancel|stop sgpa|exit sgpa|quit|never mind)\b", q):
            _SESSIONS.pop(session_id, None)
            msg = "Okay, I've cancelled the SGPA calculation. Let me know whenever you want to calculate it or ask another question!"
            return {"handled": True, "active": False, "stage": "CANCELLED", "answer": msg, "spoken_text": msg, "result": None}

        if re.search(r"\b(start again|restart|reset sgpa|start over)\b", q):
            _SESSIONS[session_id] = SGPASession(stage="AWAITING_SEMESTER")
            msg = "Sure, let's start again! Which semester would you like to calculate?"
            return {"handled": True, "active": True, "stage": "AWAITING_SEMESTER", "answer": msg, "spoken_text": msg, "result": None}

        # Stage 1: Awaiting semester
        if session.stage == "AWAITING_SEMESTER":
            sem = _extract_semester(text)
            if sem is None:
                msg = "I didn't catch the semester number. Please say a semester such as 'fifth semester'."
                return {"handled": True, "active": True, "stage": session.stage, "answer": msg, "spoken_text": msg, "result": None}
            cat = get_semester_catalog(sem)
            if not cat or not cat.compulsory_subjects:
                avail = ", ".join(str(s) for s in get_available_semesters())
                msg = f"Only Semester {avail} is currently configured with subjects. Please say 'fifth semester' to continue, or 'cancel' to exit."
                return {"handled": True, "active": True, "stage": session.stage, "answer": msg, "spoken_text": msg, "result": None}
            session.semester = sem
            if cat.optional_subjects:
                session.stage = "AWAITING_OPTIONAL"
                msg = (
                    f"Great! I'll calculate your fifth-semester SGPA. "
                    "Before we begin, which optional subject did you select: NSS, Physical Education, or Yoga?"
                )
            else:
                session.stage = "COLLECTING_MARKS"
                msg = _format_subject_prompt(cat.compulsory_subjects[0], is_first=True)
            return {"handled": True, "active": True, "stage": session.stage, "answer": msg, "spoken_text": msg, "result": None}

        cat = get_semester_catalog(session.semester or 5)

        # Stage 2: Awaiting optional subject
        if session.stage == "AWAITING_OPTIONAL":
            opt = match_optional_subject(session.semester, text)
            if not opt:
                msg = "Please select one optional subject: NSS, Physical Education, or Yoga."
                return {"handled": True, "active": True, "stage": session.stage, "answer": msg, "spoken_text": msg, "result": None}
            session.optional_subject = opt
            session.stage = "COLLECTING_MARKS"
            session.subject_index = 0
            first_subj = cat.compulsory_subjects[0]
            msg = (
                f"Got it! You selected {opt.subject_name} ({opt.course_code}). "
                f"I'll now collect marks for your {len(cat.compulsory_subjects)} compulsory subjects. "
                + _format_subject_prompt(first_subj, is_first=True)
            )
            return {"handled": True, "active": True, "stage": session.stage, "answer": msg, "spoken_text": msg, "result": None}

        # Stage 3: Collecting compulsory subject marks
        if session.stage == "COLLECTING_MARKS":
            current_subj = cat.compulsory_subjects[session.subject_index]

            if re.search(r"\b(repeat|say again|which subject)\b", q):
                msg = f"The current subject is {current_subj.subject_name}, course code {current_subj.course_code}. Please tell me your marks."
                return {"handled": True, "active": True, "stage": session.stage, "answer": msg, "spoken_text": msg, "result": None}

            # Allow correcting previous subject marks mid-flow
            if re.search(r"\b(change|update|correct|edit)\b", q) and re.search(r"\b(previous|last)\b", q):
                if session.subject_index == 0:
                    msg = "We haven't recorded a previous subject yet. Please tell me your marks for " + current_subj.subject_name + "."
                    return {"handled": True, "active": True, "stage": session.stage, "answer": msg, "spoken_text": msg, "result": None}
                prev_subj = cat.compulsory_subjects[session.subject_index - 1]
                new_val, new_cie_see = _extract_marks(text)
                if new_val is None:
                    msg = f"What should I update your marks in {prev_subj.subject_name} to?"
                    return {"handled": True, "active": True, "stage": session.stage, "answer": msg, "spoken_text": msg, "result": None}
                try:
                    if new_cie_see:
                        convert_marks_to_grade(new_val, max_marks=prev_subj.max_marks, cie=new_cie_see[0], see=new_cie_see[1])
                        session.cie_see_by_code[prev_subj.course_code] = new_cie_see
                    else:
                        convert_marks_to_grade(new_val, max_marks=prev_subj.max_marks)
                        session.cie_see_by_code.pop(prev_subj.course_code, None)
                    session.marks_by_code[prev_subj.course_code] = new_val
                except ValueError as exc:
                    msg = f"{exc} Please provide valid marks for {prev_subj.subject_name}."
                    return {"handled": True, "active": True, "stage": session.stage, "answer": msg, "spoken_text": msg, "result": None}

                disp = int(new_val) if new_val == int(new_val) else new_val
                msg = f"Updated {prev_subj.subject_name} to {disp} marks. Now back to {current_subj.subject_name}, {current_subj.course_code}. What are your marks?"
                return {"handled": True, "active": True, "stage": session.stage, "answer": msg, "spoken_text": msg, "result": None}

            marks_val, cie_see = _extract_marks(text)
            if marks_val is None:
                msg = f"I couldn't understand the marks for {current_subj.subject_name}. Please say a number between 0 and {current_subj.max_marks}."
                return {"handled": True, "active": True, "stage": session.stage, "answer": msg, "spoken_text": msg, "result": None}

            try:
                if cie_see:
                    convert_marks_to_grade(marks_val, max_marks=current_subj.max_marks, cie=cie_see[0], see=cie_see[1])
                    session.cie_see_by_code[current_subj.course_code] = cie_see
                else:
                    convert_marks_to_grade(marks_val, max_marks=current_subj.max_marks)
                    session.cie_see_by_code.pop(current_subj.course_code, None)
            except ValueError as exc:
                msg = f"{exc} Please tell me valid marks for {current_subj.subject_name}."
                return {"handled": True, "active": True, "stage": session.stage, "answer": msg, "spoken_text": msg, "result": None}

            session.marks_by_code[current_subj.course_code] = marks_val
            disp = int(marks_val) if marks_val == int(marks_val) else marks_val
            session.subject_index += 1

            if session.subject_index < len(cat.compulsory_subjects):
                next_subj = cat.compulsory_subjects[session.subject_index]
                msg = f"Got it. You scored {disp} marks in {current_subj.subject_name}. " + _format_subject_prompt(next_subj)
                return {"handled": True, "active": True, "stage": session.stage, "answer": msg, "spoken_text": msg, "result": None}

            session.stage = "CONFIRMING_MARKS"
            summary = _format_confirmation_summary(session)
            spoken = (
                f"Got it, {disp} marks in {current_subj.subject_name}. "
                "I have collected marks for all eight compulsory subjects. "
                "Say 'confirm' to calculate your SGPA, or tell me any subject marks to change."
            )
            return {"handled": True, "active": True, "stage": session.stage, "answer": summary, "spoken_text": spoken, "result": None}

        # Stage 4: Confirming marks before final SGPA calculation
        if session.stage == "CONFIRMING_MARKS":
            if re.search(r"\b(confirm|yes|calculate|proceed|correct|done|ok|okay)\b", q) and not re.search(r"\b(change|update|edit)\b", q):
                calc = calculate_sgpa(
                    session.semester,
                    session.marks_by_code,
                    selected_optional=session.optional_subject,
                    cie_see_by_code=session.cie_see_by_code,
                )
                _SESSIONS.pop(session_id, None)
                announcement = _build_final_announcement(calc)
                return {
                    "handled": True,
                    "active": False,
                    "stage": "COMPLETED",
                    "answer": announcement,
                    "spoken_text": announcement,
                    "result": calc,
                }

            # Allow changing a subject's marks during confirmation
            target_subj = _match_subject_in_utterance(session.semester, text)
            if not target_subj and re.search(r"\b(previous|last)\b", q):
                target_subj = cat.compulsory_subjects[-1]

            new_val, new_cie_see = _extract_marks(text)
            if target_subj and new_val is not None:
                try:
                    if new_cie_see:
                        convert_marks_to_grade(new_val, max_marks=target_subj.max_marks, cie=new_cie_see[0], see=new_cie_see[1])
                        session.cie_see_by_code[target_subj.course_code] = new_cie_see
                    else:
                        convert_marks_to_grade(new_val, max_marks=target_subj.max_marks)
                        session.cie_see_by_code.pop(target_subj.course_code, None)
                    session.marks_by_code[target_subj.course_code] = new_val
                    disp = int(new_val) if new_val == int(new_val) else new_val
                    msg = f"Updated {target_subj.subject_name} to {disp} marks. Say 'confirm' to calculate your SGPA, or change another subject."
                    return {"handled": True, "active": True, "stage": session.stage, "answer": msg, "spoken_text": msg, "result": None}
                except ValueError as exc:
                    msg = f"{exc} Please provide valid marks for {target_subj.subject_name}."
                    return {"handled": True, "active": True, "stage": session.stage, "answer": msg, "spoken_text": msg, "result": None}

            msg = "Please say 'confirm' to calculate your SGPA, or say 'change <subject> to <marks>' to update a score."
            return {"handled": True, "active": True, "stage": session.stage, "answer": msg, "spoken_text": msg, "result": None}

    return {"handled": False, "active": False, "stage": "", "answer": "", "spoken_text": "", "result": None}
