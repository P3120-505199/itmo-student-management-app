package ru.itmo.weblab3.service;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import jakarta.transaction.Transactional;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import jakarta.ws.rs.BadRequestException;
import jakarta.ws.rs.NotFoundException;
import jakarta.ws.rs.WebApplicationException;
import ru.itmo.weblab3.exception.ConflictException;
import ru.itmo.weblab3.dto.StudentCreateDto;
import ru.itmo.weblab3.dto.StudentResponseDto;
import ru.itmo.weblab3.dto.StudentUpdateDto;
import ru.itmo.weblab3.dto.StudentPatchDto;
import ru.itmo.weblab3.entity.Student;
import ru.itmo.weblab3.repository.StudentRepository;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

@ApplicationScoped
public class StudentService {

    @Inject
    private StudentRepository studentRepository;

    @Inject
    private OutboxService outboxService;

    @PersistenceContext(unitName = "studentPU")
    private EntityManager entityManager;

    public List<StudentResponseDto> findFiltered(
            String fullName,
            Integer isuId,
            String group,
            Integer dormitoryNumber,
            Integer roomNumber,
            LocalDate moveInDate,
            Boolean isForeign,
            String notes,
            String sortBy,
            String sortDirection,
            Integer page,
            Integer size
    ) {

        if (sortBy == null || sortBy.isBlank()) {
            sortBy = "id";
        }

        if (sortDirection == null || sortDirection.isBlank()) {
            sortDirection = "asc";
        }

        if (page == null) {
            page = 0;
        }

        if (size == null) {
            size = 20;
        }

        if (isuId != null && (isuId < 100000 || isuId > 999999)) {
            throw new BadRequestException(
                    "ISU ID должен представлять собой шестизначное число"
            );
        }

        if (dormitoryNumber != null
                && (dormitoryNumber < 1 || dormitoryNumber > 99)) {
            throw new BadRequestException(
                    "dormitoryNumber должен быть в диапазоне от 1 до 99"
            );
        }

        if (roomNumber != null
                && (roomNumber < 1 || roomNumber > 9999)) {
            throw new BadRequestException(
                    "roomNumber должен быть в диапазоне от 1 до 9999"
            );
        }

        if (!sortBy.equals("id")
                && !sortBy.equals("fullName")
                && !sortBy.equals("isuId")
                && !sortBy.equals("group")
                && !sortBy.equals("dormitoryNumber")
                && !sortBy.equals("roomNumber")
                && !sortBy.equals("moveInDate")
                && !sortBy.equals("isForeign")
                && !sortBy.equals("notes")) {

            throw new BadRequestException(
                    "Неизвестное поле для сортировки"
            );
        }

        if (!sortDirection.equalsIgnoreCase("asc")
                && !sortDirection.equalsIgnoreCase("desc")) {
            throw new BadRequestException(
                    "sortDirection должно принимать значение asc или desc"
            );
        }

        if (page < 0) {
            throw new BadRequestException(
                    "page должна быть больше или равна 0"
            );
        }

        if (size < 1 || size > 100) {
            throw new BadRequestException(
                    "size должен быть в диапазоне от 1 до 100"
            );
        }

        List<Student> students = studentRepository.findFiltered(
                fullName,
                isuId,
                group,
                dormitoryNumber,
                roomNumber,
                moveInDate,
                isForeign,
                notes,
                sortBy,
                sortDirection,
                page,
                size
        );

        List<StudentResponseDto> result = new ArrayList<>();

        for (Student student : students) {
            result.add(toResponseDto(student));
        }

        return result;
    }

    private void checkIsuId(
            Integer isuId,
            Long currentStudentId
    ) {
        Student existingStudent = studentRepository
                .findByIsuId(isuId)
                .orElse(null);

        if (existingStudent != null
                && !existingStudent.getId().equals(currentStudentId)) {
            throw new ConflictException(
                    "Студент с таким ISU ID уже существует; если он удалён, восстановите существующую запись"
            );
        }
    }

    @Transactional
    public StudentResponseDto create(StudentCreateDto dto, String actor) {
        checkIsuId(dto.getIsuId(), null);

        Student student = new Student(
                dto.getFullName(),
                dto.getIsuId(),
                dto.getGroup(),
                dto.getDormitoryNumber(),
                dto.getRoomNumber(),
                dto.getMoveInDate(),
                dto.getIsForeign(),
                dto.getNotes() == null ? "" : dto.getNotes()
        );

        Student savedStudent = studentRepository.save(student);
        StudentResponseDto result = toResponseDto(savedStudent);
        writeHistory(result, "STUDENT_CREATED", actor);
        return result;
    }

    /** Appends a complete SCD Type 4 snapshot. Existing history rows are never updated. */
    private Long writeHistory(StudentResponseDto student, String eventType, String actor) {
        Number id = (Number) entityManager.createNativeQuery("""
            INSERT INTO students_history (
                student_id, fullname, isuid, student_group, dormitorynumber,
                roomnumber, moveindate, isforeign, notes, version,
                event_type, actor, created_at
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, now()
            ) RETURNING id
            """)
            .setParameter(1, student.getId())
            .setParameter(2, student.getFullName())
            .setParameter(3, student.getIsuId())
            .setParameter(4, student.getGroup())
            .setParameter(5, student.getDormitoryNumber())
            .setParameter(6, student.getRoomNumber())
            .setParameter(7, student.getMoveInDate())
            .setParameter(8, student.getIsForeign())
            .setParameter(9, student.getNotes())
            .setParameter(10, student.getVersion())
            .setParameter(11, eventType)
            .setParameter(12, actor == null || actor.isBlank() ? "unknown" : actor)
            .getSingleResult();
        // This row lock serializes revisions in commit order across concurrent mutations.
        int revisionRows = entityManager.createNativeQuery(
                "UPDATE dataset_revision SET revision = revision + 1 WHERE singleton = TRUE"
        ).executeUpdate();
        if (revisionRows != 1) {
            throw new IllegalStateException("dataset_revision singleton row is missing");
        }
        outboxService.studentEvent(id.longValue());
        return id.longValue();
    }

    private void requireExpectedVersion(Long expectedVersion, Student student) {
        if (expectedVersion == null) {
            throw new WebApplicationException("If-Match header is required", 428);
        }
        if (!expectedVersion.equals(student.getVersion())) {
            throw new ConflictException("Student version conflict");
        }
    }

    private boolean sameStudentData(StudentResponseDto left, StudentResponseDto right) {
        return Objects.equals(left.getFullName(), right.getFullName())
                && Objects.equals(left.getIsuId(), right.getIsuId())
                && Objects.equals(left.getGroup(), right.getGroup())
                && Objects.equals(left.getDormitoryNumber(), right.getDormitoryNumber())
                && Objects.equals(left.getRoomNumber(), right.getRoomNumber())
                && Objects.equals(left.getMoveInDate(), right.getMoveInDate())
                && Objects.equals(left.getIsForeign(), right.getIsForeign())
                && Objects.equals(left.getNotes(), right.getNotes());
    }

    private StudentResponseDto toResponseDto(Student student) {
        return new StudentResponseDto(
                student.getId(),
                student.getFullName(),
                student.getIsuId(),
                student.getGroup(),
                student.getDormitoryNumber(),
                student.getRoomNumber(),
                student.getMoveInDate(),
                student.getIsForeign(),
                student.getNotes(),
                student.getVersion()
        );
    }

    /** Reads the commit-serialized dataset revision used to detect changes during CSV export. */
    @Transactional
    public long getRevision() {
        Number revision = (Number) entityManager
                .createNativeQuery("SELECT revision FROM dataset_revision WHERE singleton = TRUE")
                .getSingleResult();
        return revision.longValue();
    }

    public StudentResponseDto findById(Long id) {
        Student student = studentRepository.findById(id)
                .orElseThrow(() ->
                        new NotFoundException("Student not found")
                );

        return toResponseDto(student);
    }

    @Transactional
    public StudentResponseDto update(Long id, StudentUpdateDto dto, String actor, Long expectedVersion) {
        lockStudentRow(id);
        Student student = studentRepository.findById(id)
                .orElseThrow(() -> new NotFoundException("Student not found"));
        entityManager.refresh(student); // re-read after the row lock: a concurrent commit may be newer than the cache
        requireExpectedVersion(expectedVersion, student);
        StudentResponseDto before = toResponseDto(student);
        checkIsuId(dto.getIsuId(), id);

        student.setFullName(dto.getFullName());
        student.setIsuId(dto.getIsuId());
        student.setGroup(dto.getGroup());
        student.setDormitoryNumber(dto.getDormitoryNumber());
        student.setRoomNumber(dto.getRoomNumber());
        student.setMoveInDate(dto.getMoveInDate());
        student.setIsForeign(dto.getIsForeign());
        student.setNotes(dto.getNotes() == null ? "" : dto.getNotes());

        entityManager.flush();
        StudentResponseDto result = toResponseDto(student);
        if (!sameStudentData(before, result)) {
            writeHistory(result, "STUDENT_UPDATED", actor);
        }
        return result;
    }

    @Transactional
    public StudentResponseDto patch(Long id, StudentPatchDto dto, String actor, Long expectedVersion) {
        lockStudentRow(id);
        Student student = studentRepository.findById(id)
                .orElseThrow(() -> new NotFoundException("Student not found"));
        entityManager.refresh(student); // re-read after the row lock: a concurrent commit may be newer than the cache
        requireExpectedVersion(expectedVersion, student);
        StudentResponseDto before = toResponseDto(student);

        if (dto.getIsuId() != null) checkIsuId(dto.getIsuId(), id);
        if (dto.getFullName() != null) student.setFullName(dto.getFullName());
        if (dto.getIsuId() != null) student.setIsuId(dto.getIsuId());
        if (dto.getGroup() != null) student.setGroup(dto.getGroup());
        if (dto.getDormitoryNumber() != null) student.setDormitoryNumber(dto.getDormitoryNumber());
        if (dto.getRoomNumber() != null) student.setRoomNumber(dto.getRoomNumber());
        if (dto.getMoveInDate() != null) student.setMoveInDate(dto.getMoveInDate());
        if (dto.getIsForeign() != null) student.setIsForeign(dto.getIsForeign());
        if (dto.getNotes() != null) student.setNotes(dto.getNotes());

        entityManager.flush();
        StudentResponseDto result = toResponseDto(student);
        if (!sameStudentData(before, result)) {
            writeHistory(result, "STUDENT_UPDATED", actor);
        }
        return result;
    }

    /**
     * Soft delete: the physical row stays (FK from history, unique ISU ID). The deletion time is
     * PostgreSQL now(), the same transaction timestamp that writeHistory() stores as created_at,
     * so students.deleted_at equals created_at of the STUDENT_DELETED snapshot.
     */
    @Transactional
    public void delete(Long id, String actor) {
        lockStudentRow(id);
        Student student = loadLockedStudent(id);
        if (student.getDeletedAt() != null) {
            throw new ConflictException("Student is already deleted");
        }

        int changed = entityManager.createNativeQuery("""
            UPDATE students
            SET deleted_at = now(),
                version = version + 1
            WHERE id = ?1
              AND deleted_at IS NULL
            """)
            .setParameter(1, id)
            .executeUpdate();
        if (changed != 1) {
            throw new ConflictException("Student is already deleted");
        }
        // The native UPDATE already advanced version; JPA must not increment it again.
        entityManager.refresh(student);
        writeHistory(toResponseDto(student), "STUDENT_DELETED", actor);
    }

    @Transactional
    public StudentResponseDto restore(Long id, String actor) {
        lockStudentRow(id);
        Student student = loadLockedStudent(id);
        if (student.getDeletedAt() == null) {
            throw new ConflictException("Student is not deleted");
        }

        int changed = entityManager.createNativeQuery("""
            UPDATE students
            SET deleted_at = NULL,
                version = version + 1
            WHERE id = ?1
              AND deleted_at IS NOT NULL
            """)
            .setParameter(1, id)
            .executeUpdate();
        if (changed != 1) {
            throw new ConflictException("Student is not deleted");
        }
        entityManager.refresh(student);
        StudentResponseDto restoredSnapshot = toResponseDto(student);
        writeHistory(restoredSnapshot, "STUDENT_RESTORED", actor);
        return restoredSnapshot;
    }

    /** Current state including deleted students, re-read after the row lock was acquired. */
    private Student loadLockedStudent(Long id) {
        Student student = studentRepository.findIncludingDeletedById(id)
                .orElseThrow(() -> new NotFoundException("Student not found"));
        // A concurrent transaction may have committed while we waited for the lock;
        // do not trust a possibly stale cached entity.
        entityManager.refresh(student);
        return student;
    }

    private void lockStudentRow(Long studentId) {
        List<?> lockedRows = entityManager.createNativeQuery(
                "SELECT id FROM students WHERE id = ?1 FOR UPDATE"
        ).setParameter(1, studentId).getResultList();
        if (lockedRows.isEmpty()) {
            throw new NotFoundException("Student not found");
        }
    }

}