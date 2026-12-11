import asyncio
from sqlalchemy import select
from app.core.database import AsyncSessionLocal
from app.core.security import get_password_hash
from app.models.user import User
from app.models.academic import Batch, Branch, Subject

async def seed_initial_data():
    async with AsyncSessionLocal() as db:
        # Check if users already seeded
        res = await db.execute(select(User).where(User.username == "admin"))
        if res.scalar_one_or_none():
            print("Database already seeded.")
            return

        print("Seeding initial users, batches, and branches...")

        # 1. Users
        admin_user = User(
            username="admin",
            email="admin@nirmalacollege.edu.in",
            password_hash=get_password_hash("admin123"),
            full_name="Academic Cell Admin",
            role="admin",
        )
        principal_user = User(
            username="principal",
            email="principal@nirmalacollege.edu.in",
            password_hash=get_password_hash("principal123"),
            full_name="Prof. M D Sreekumar",
            role="principal",
        )
        db.add(admin_user)
        db.add(principal_user)

        # 2. Branches
        branches = [
            Branch(code="AD", name="Artificial Intelligence & Data Science"),
            Branch(code="CE", name="Civil Engineering"),
            Branch(code="CS", name="Computer Science"),
            Branch(code="CY", name="Cyber Security"),
            Branch(code="MC", name="Mechatronics Engineering"),
            Branch(code="ME", name="Mechanical Engineering"),
        ]
        db.add_all(branches)

        # 3. Batches
        batches = [
            Batch(name="2020-2024", admission_year=2020, graduation_year=2024, regulation_scheme="2019"),
            Batch(name="2021-2025", admission_year=2021, graduation_year=2025, regulation_scheme="2019"),
            Batch(name="2022-2026", admission_year=2022, graduation_year=2026, regulation_scheme="2019"),
            Batch(name="2023-2027", admission_year=2023, graduation_year=2027, regulation_scheme="2019"),
        ]
        db.add_all(batches)

        await db.commit()
        print("Database seeding completed successfully.")

if __name__ == "__main__":
    asyncio.run(seed_initial_data())
