import uuid
from sqlalchemy import select, delete
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.student import Student, StudentEffectiveCourse
from app.models.result import ResultAttempt, StudentSemesterSummary
from app.models.academic import Subject, Batch
from app.services.grading_engine import GradingEngine


class ResultMerger:
    @staticmethod
    async def recalculate_student_effective_result(
        db: AsyncSession,
        student_id: uuid.UUID,
        commit: bool = True,
    ):
        # 1. Fetch student
        stmt_student = select(Student).where(Student.id == student_id)
        res_student = await db.execute(stmt_student)
        student = res_student.scalar_one_or_none()
        if not student:
            return

        # Fetch batch scheme
        stmt_batch = select(Batch).where(Batch.id == student.batch_id)
        res_batch = await db.execute(stmt_batch)
        batch = res_batch.scalar_one_or_none()
        _scheme = batch.regulation_scheme if batch else "2019"

        # 2. Fetch all historical attempts for student ordered by created_at asc
        stmt_attempts = (
            select(ResultAttempt)
            .where(ResultAttempt.student_id == student_id)
            .order_by(ResultAttempt.created_at.asc())
        )
        res_attempts = await db.execute(stmt_attempts)
        all_attempts = res_attempts.scalars().all()

        # Group by subject_id
        subject_attempts_map = {}
        for att in all_attempts:
            subject_attempts_map.setdefault(att.subject_id, []).append(att)

        # Remove stale effective courses for subjects no longer attempted
        active_subject_ids = list(subject_attempts_map.keys())
        if active_subject_ids:
            await db.execute(
                delete(StudentEffectiveCourse).where(
                    StudentEffectiveCourse.student_id == student_id,
                    ~StudentEffectiveCourse.subject_id.in_(active_subject_ids),
                )
            )
        else:
            await db.execute(
                delete(StudentEffectiveCourse).where(
                    StudentEffectiveCourse.student_id == student_id
                )
            )

        # 3. Update or insert student_effective_courses
        semester_registered = {i: 0 for i in range(1, 9)}
        semester_passed = {i: 0 for i in range(1, 9)}
        semester_backlogs = {i: 0 for i in range(1, 9)}
        sem_reg_points_credits = {i: [] for i in range(1, 9)}
        sem_eff_points_credits = {i: [] for i in range(1, 9)}

        total_earned_points = 0.0
        total_registered_credits = 0.0
        total_active_backlogs = 0

        for subject_id, attempts in subject_attempts_map.items():
            stmt_subj = select(Subject).where(Subject.id == subject_id)
            res_subj = await db.execute(stmt_subj)
            subject = res_subj.scalar_one_or_none()
            if not subject:
                continue

            sem = subject.semester
            credits = float(subject.credits)
            semester_registered[sem] += 1

            passed_attempts = [a for a in attempts if a.is_pass]
            best_pass_attempt = (
                max(passed_attempts, key=lambda a: float(a.grade_point))
                if passed_attempts
                else None
            )
            latest_attempt = attempts[-1]

            reg_attempt = next((a for a in attempts if a.attempt_type == "regular"), attempts[0])
            if reg_attempt:
                reg_pt = float(reg_attempt.grade_point) if reg_attempt.is_pass else 0.0
                sem_reg_points_credits[sem].append((reg_pt, credits))

            if best_pass_attempt:
                is_cleared = True
                best_grade = best_pass_attempt.grade
                effective_point = float(best_pass_attempt.grade_point)
                semester_passed[sem] += 1
            else:
                is_cleared = False
                best_grade = latest_attempt.grade
                effective_point = 0.0
                semester_backlogs[sem] += 1
                total_active_backlogs += 1

            sem_eff_points_credits[sem].append((effective_point, credits))
            total_earned_points += effective_point * credits
            total_registered_credits += credits

            stmt_eff = select(StudentEffectiveCourse).where(
                StudentEffectiveCourse.student_id == student_id,
                StudentEffectiveCourse.subject_id == subject_id,
            )
            res_eff = await db.execute(stmt_eff)
            eff_course = res_eff.scalar_one_or_none()

            if eff_course:
                eff_course.latest_attempt_id = latest_attempt.id
                eff_course.best_grade = best_grade
                eff_course.is_cleared = is_cleared
                eff_course.attempts_count = len(attempts)
            else:
                eff_course = StudentEffectiveCourse(
                    student_id=student_id,
                    subject_id=subject_id,
                    latest_attempt_id=latest_attempt.id,
                    best_grade=best_grade,
                    is_cleared=is_cleared,
                    attempts_count=len(attempts),
                )
                db.add(eff_course)

        # 4. Update or prune student_semester_summaries
        cum_points = 0.0
        cum_credits = 0.0
        for sem in range(1, 9):
            if semester_registered[sem] > 0:
                reg_sgpa = GradingEngine.calculate_sgpa(sem_reg_points_credits[sem])
                eff_sgpa = GradingEngine.calculate_sgpa(sem_eff_points_credits[sem])
                for pt, cr in sem_eff_points_credits[sem]:
                    cum_points += pt * cr
                    cum_credits += cr
                cum_cgpa = round(cum_points / cum_credits, 2) if cum_credits > 0 else 0.0

                stmt_summary = select(StudentSemesterSummary).where(
                    StudentSemesterSummary.student_id == student_id,
                    StudentSemesterSummary.semester == sem,
                )
                res_sum = await db.execute(stmt_summary)
                summary = res_sum.scalar_one_or_none()

                if summary:
                    summary.regular_sgpa = reg_sgpa
                    summary.effective_sgpa = eff_sgpa
                    summary.cgpa = cum_cgpa
                    summary.total_registered = semester_registered[sem]
                    summary.total_passed = semester_passed[sem]
                    summary.active_backlogs = semester_backlogs[sem]
                    summary.has_all_pass = semester_backlogs[sem] == 0
                else:
                    summary = StudentSemesterSummary(
                        student_id=student_id,
                        semester=sem,
                        regular_sgpa=reg_sgpa,
                        effective_sgpa=eff_sgpa,
                        cgpa=cum_cgpa,
                        total_registered=semester_registered[sem],
                        total_passed=semester_passed[sem],
                        active_backlogs=semester_backlogs[sem],
                        has_all_pass=semester_backlogs[sem] == 0,
                    )
                    db.add(summary)
            else:
                await db.execute(
                    delete(StudentSemesterSummary).where(
                        StudentSemesterSummary.student_id == student_id,
                        StudentSemesterSummary.semester == sem,
                    )
                )

        # 5. Update student overall standing
        overall_cgpa = (
            round(total_earned_points / total_registered_credits, 2)
            if total_registered_credits > 0
            else 0.0
        )
        student.current_cgpa = overall_cgpa
        student.total_backlogs = total_active_backlogs

        if commit:
            await db.commit()
