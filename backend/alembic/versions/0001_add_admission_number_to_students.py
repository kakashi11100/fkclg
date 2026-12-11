"""add admission_number to students

Revision ID: 0001_add_admission_number
Revises: 
Create Date: 2026-11-13 00:40:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0001_add_admission_number'
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'students',
        sa.Column('admission_number', sa.String(length=30), nullable=True)
    )
    op.create_index(
        op.f('ix_students_admission_number'),
        'students',
        ['admission_number'],
        unique=True
    )


def downgrade() -> None:
    op.drop_index(op.f('ix_students_admission_number'), table_name='students')
    op.drop_column('students', 'admission_number')
