```mermaid
erDiagram
    ROLES ||--o{ USERS : "has"
    USERS ||--o| TENANTS : "is profile of"
    USERS ||--o{ PROPERTIES : "owns"
    USERS }o--o{ PROPERTIES : "works on (property_staff)"
    PROPERTIES ||--o{ BUILDINGS : contains
    BUILDINGS ||--o{ UNITS : contains
    UNITS ||--o{ RENTAL_APPLICATIONS : "applied for"
    USERS ||--o{ RENTAL_APPLICATIONS : submits
    TENANTS ||--o{ LEASES : signs
    UNITS ||--o{ LEASES : "leased under"
    LEASES ||--o{ LEASE_AMENDMENTS : "amended by"
    LEASES |o--o{ LEASES : "renewed by"
    LEASES ||--o{ RENT_BILLS : generates
    LEASES ||--o{ UTILITY_BILLS : generates
    LEASES ||--o{ PAYMENTS : receives
    PAYMENTS ||--o{ PAYMENT_ALLOCATIONS : "split into"
    RENT_BILLS ||--o{ PAYMENT_ALLOCATIONS : "settled by"
    UTILITY_BILLS ||--o{ PAYMENT_ALLOCATIONS : "settled by"
    LEASES ||--o{ CONTRACTS : "documented by"
    PROPERTIES ||--o{ PROPERTY_PHOTOS : "shown in"
    USERS ||--o{ PROPERTY_PHOTOS : uploads
    UNITS ||--o{ MAINTENANCE_REQUESTS : has
    MAINTENANCE_REQUESTS ||--o{ MAINTENANCE_ASSIGNMENTS : "assigned via"
    USERS ||--o{ MAINTENANCE_ASSIGNMENTS : "performs"
    UNITS ||--o{ INSPECTIONS : undergoes
    TENANTS ||--o{ COMPLAINTS : files
    NOTICES ||--o{ NOTICE_RECIPIENTS : "sent to"
    USERS ||--o{ NOTICE_RECIPIENTS : receives
    USERS ||--o{ AUDIT_LOGS : "acts in"
    USERS ||--o{ PASSWORD_HISTORY : "used earlier"

    USERS {
        bigint user_id PK
        varchar email UK
        text password_hash
        smallint role_id FK
        boolean is_active
    }
    PASSWORD_HISTORY {
        bigint history_id PK
        bigint user_id FK
        text password_hash
        timestamptz created_at
    }

    PROPERTIES {
        bigint property_id PK
        varchar name
        bigint owner_user_id FK
    }

    BUILDINGS {
        bigint building_id PK
        bigint property_id FK
        varchar name
    }

    UNITS {
        bigint unit_id PK
        bigint building_id FK
        varchar unit_number
        numeric rental_rate
        varchar manual_status
    }

    TENANTS {
        bigint tenant_id PK
        bigint user_id FK
    }

    LEASES {
        bigint lease_id PK
        bigint tenant_id FK
        bigint unit_id FK
        date start_date
        date end_date
        numeric monthly_rent
        varchar status "Draft, Pending Approval, Active, Expired, Terminated, Cancelled (012)"
        timestamptz cancelled_at
        bigint cancelled_by FK
        bigint renewal_of FK "the lease this one renews (013)"
    }

    LEASE_AMENDMENTS {
        bigint amendment_id PK
        bigint lease_id FK
        date new_end_date
        numeric new_monthly_rent
        bigint requested_by FK
        timestamptz approved_at
        timestamptz rejected_at "012"
        timestamptz cancelled_at "012"
        text decision_reason "012"
    }

    RENT_BILLS {
        bigint rent_bill_id PK
        bigint lease_id FK
        date due_date
        numeric amount
    }

    PAYMENTS {
        bigint payment_id PK
        bigint lease_id FK
        numeric amount
    }

    PAYMENT_ALLOCATIONS {
        bigint allocation_id PK
        bigint payment_id FK
        bigint rent_bill_id FK
        bigint utility_bill_id FK
        numeric amount
    }

    MAINTENANCE_REQUESTS {
        bigint request_id PK
        bigint unit_id FK
        varchar status
    }

    MAINTENANCE_ASSIGNMENTS {
        bigint assignment_id PK
        bigint request_id FK
        bigint staff_user_id FK
    }

    PROPERTY_PHOTOS {
        bigint photo_id PK
        bigint property_id FK
        varchar stored_filename UK
        varchar mime_type
        boolean is_cover
        int sort_order
        bigint uploaded_by FK
        timestamptz removed_at
    }
```