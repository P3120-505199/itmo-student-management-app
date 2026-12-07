package ru.itmo.weblab3.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;

import java.time.LocalDate;
import java.time.OffsetDateTime;

@Entity
@Table(name = "students_history")
public class StudentHistory {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "student_id", nullable = false)
    private Student student;

    @Column(name = "fullname", nullable = false, length = 255)
    private String fullName;

    @Column(name = "isuid", nullable = false)
    private Integer isuId;

    @Column(name = "student_group", nullable = false)
    private String group;

    @Column(name = "dormitorynumber", nullable = false)
    private Integer dormitoryNumber;

    @Column(name = "roomnumber", nullable = false)
    private Integer roomNumber;

    @Column(name = "moveindate", nullable = false)
    private LocalDate moveInDate;

    @Column(name = "isforeign", nullable = false)
    private Boolean isForeign;

    @Column(name = "notes", length = 255)
    private String notes;

    @Column(name = "version", nullable = false)
    private Long version;

    @Column(name = "event_type", nullable = false, length = 32)
    private String eventType;

    @Column(name = "actor", nullable = false, length = 128)
    private String actor;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt;

    protected StudentHistory() {
    }
}
