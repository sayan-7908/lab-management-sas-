-- Allow one teacher to be responsible for multiple active labs while keeping
-- the single active responsible teacher invariant per physical lab.
DROP INDEX "TeacherLabAssignment_active_teacher_key";
