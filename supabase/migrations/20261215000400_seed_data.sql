-- =============================================================================
-- Initial data: workshops, email templates, default settings
-- Safe to re-run (ON CONFLICT DO NOTHING) and never overwrites admin edits.
-- =============================================================================

insert into public.workshops (slug, name, capacity, sort_order, limited_seats_threshold) values
  ('suturing-on-silicon-pads', 'Suturing on Silicon Pads', 16, 10, 3),
  ('squint-station', 'Squint Station', 4, 20, 1),
  ('eyelid-laceration-and-defect-repair', 'Primary Eyelid Laceration and Eyelid Defect Repair', 8, 30, 2)
on conflict (slug) do nothing;

insert into public.app_settings (key, value) values
  ('reference_format', '{"application_prefix": "OWT", "registration_prefix": "OWL", "padding": 5}'),
  ('eligibility', '{
      "accept_foreign_id": false,
      "pmdc_pattern": "^[A-Z0-9][A-Z0-9/-]{2,19}$",
      "pmdc_hint": "Enter your PMDC registration number exactly as issued, e.g. 12345-P",
      "allowed_designations": ["RESIDENT", "POSTGRADUATE_TRAINEE", "CONSULTANT", "OTHER"]
   }'),
  ('registration_policy', '{"one_active_application_per_person": true}'),
  ('notifications', '{"admin_emails": []}'),
  ('retention', '{"registration_days": 730, "activity_log_days": 1095}')
on conflict (key) do nothing;

insert into public.email_templates (email_type, subject, body) values
('ACKNOWLEDGEMENT', 'Ophthalmic Wet Lab – Registration Received',
'Dear {{participant_name}},

Thank you for registering for the Ophthalmic Wet Lab at the Department of Ophthalmology, Nishtar Hospital, Multan.

Your registration application has been successfully received.

Application Reference: {{application_reference}}

Selected Workshop: {{workshop_name}}

Your application is currently under review by the department.

Please note that this acknowledgement does not confirm your seat.

You will receive a separate email regarding your registration status.

Regards,

Ophthalmic Wet Lab Registration Team
Department of Ophthalmology
Nishtar Hospital, Multan'),

('ADMIN_NOTIFICATION', 'New registration: {{application_reference}} – {{workshop_name}}',
'A new Ophthalmic Wet Lab registration has been submitted and is awaiting review.

Application Reference: {{application_reference}}
Participant Name: {{participant_name}}
Designation: {{designation}}
Institution: {{institution}}
Workshop: {{workshop_name}}
Email: {{email}}
Mobile: {{mobile_number}}
Submitted: {{submitted_at}}

Review this application in the secure dashboard:
{{dashboard_link}}

CNIC and PMDC details are available only to authorised administrators in the dashboard.'),

('CONFIRMATION', 'Ophthalmic Wet Lab – Registration Confirmed',
'Dear {{participant_name}},

We are pleased to inform you that your registration for the Ophthalmic Wet Lab at the Department of Ophthalmology, Nishtar Hospital, Multan has been approved.

Registration Number: {{registration_number}}

Workshop: {{workshop_name}}

Your seat has been confirmed.

Please retain this email for your records.

We look forward to welcoming you.

Regards,

Ophthalmic Wet Lab Registration Team
Department of Ophthalmology
Nishtar Hospital, Multan'),

('WAITLIST_PROMOTION', 'Ophthalmic Wet Lab – Seat Available: Registration Confirmed',
'Dear {{participant_name}},

A seat has become available and your waitlisted application for the Ophthalmic Wet Lab at the Department of Ophthalmology, Nishtar Hospital, Multan has now been approved.

Registration Number: {{registration_number}}

Workshop: {{workshop_name}}

Your seat has been confirmed.

Please retain this email for your records.

We look forward to welcoming you.

Regards,

Ophthalmic Wet Lab Registration Team
Department of Ophthalmology
Nishtar Hospital, Multan'),

('REJECTION', 'Ophthalmic Wet Lab – Registration Update',
'Dear {{participant_name}},

Thank you for your interest in the Ophthalmic Wet Lab at the Department of Ophthalmology, Nishtar Hospital, Multan.

Application Reference: {{application_reference}}

Workshop: {{workshop_name}}

After careful review, we regret that we are unable to offer you a seat for this session.

We appreciate your interest and encourage you to apply for future sessions.

Regards,

Ophthalmic Wet Lab Registration Team
Department of Ophthalmology
Nishtar Hospital, Multan'),

('WAITLIST', 'Ophthalmic Wet Lab – Application Waitlisted',
'Dear {{participant_name}},

Thank you for registering for the Ophthalmic Wet Lab at the Department of Ophthalmology, Nishtar Hospital, Multan.

Application Reference: {{application_reference}}

Workshop: {{workshop_name}}

All seats for this workshop are currently allocated, and your application has been placed on the waiting list.

If a seat becomes available, the department will review your application and contact you. Being on the waiting list does not confirm a seat.

Regards,

Ophthalmic Wet Lab Registration Team
Department of Ophthalmology
Nishtar Hospital, Multan'),

('CANCELLATION', 'Ophthalmic Wet Lab – Registration Cancelled',
'Dear {{participant_name}},

This email is to inform you that your registration for the Ophthalmic Wet Lab at the Department of Ophthalmology, Nishtar Hospital, Multan has been cancelled.

Application Reference: {{application_reference}}

Workshop: {{workshop_name}}

If you believe this is an error, please contact the department.

Regards,

Ophthalmic Wet Lab Registration Team
Department of Ophthalmology
Nishtar Hospital, Multan'),

('DUPLICATE_NOTICE', 'Ophthalmic Wet Lab – Duplicate Registration Attempt',
'Dear {{participant_name}},

We received a new registration submission that matches your existing application for the Ophthalmic Wet Lab.

Existing Application Reference: {{application_reference}}

Workshop: {{workshop_name}}

No new application was created, and your existing application is unchanged. If you need to correct your details or change your workshop, please reply to this email or contact the department.

If you did not make this submission, no action is required.

Regards,

Ophthalmic Wet Lab Registration Team
Department of Ophthalmology
Nishtar Hospital, Multan')
on conflict (email_type) do nothing;
