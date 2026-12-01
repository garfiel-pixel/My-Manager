/* ============================================================
   PPC AND GOJEP APPLICANT TOOL - CONTENT
   ------------------------------------------------------------
   Every phase, item, fee and follow-up note lives here. The page
   shell (src/ppc/pages.js) and the client renderer (js/ppc-tool.js)
   contain no phase copy.

   Rules that matter when editing this file:
   - Item ids are permanent. Change the copy, never the id. A changed
     id orphans saved progress.
   - Every phase carries an afterNote. It is required. It says what to
     do with the documents just produced, what to keep, what comes next
     and which date to note.
   - No em dashes and no en dashes anywhere. Use a full stop, a comma,
     a colon, or "1 to 5".
   - A fee figure is published only when it has been checked against
     the current PPC schedule. An unverified figure renders as a link.
   ============================================================ */

export const CONTENT_VERSION = '2026-12-01';
export const VERIFIED_ON = '2026-12-01';

export const HOLDINGS = [
  {
    key: 'gojep',
    label: 'Activated GOJEP account',
    hint: 'You can sign in and see PPC Administration on the left menu.'
  },
  {
    key: 'tcc',
    label: 'Current TCC or TCL',
    hint: 'The certificate shows a future expiry date in your exact legal name.'
  },
  {
    key: 'coj',
    label: 'COJ registration and a status letter',
    hint: 'You hold the certificate of incorporation or business name, plus a status letter dated within two months.'
  },
  {
    key: 'declarations',
    label: 'Declaration Forms 1 and 2 already signed',
    hint: 'Both forms were signed in front of a JP or Notary on the same date, and that date is within three months.'
  }
];

export const TRACKS = {
  A: {
    id: 'A',
    label: 'GOJEP supplier account only',
    short: 'GOJEP only',
    needsGrade: false,
    needsStartup: false,
    summary: 'A GOJEP account and a current TCC, for tenders below the PPC threshold.',
    completion:
      'This path does not permit bidding above the PPC threshold. If a tender you want sits above it, switch to Goods and Services or Works now. Your GOJEP account and TCC carry over, so you will not repeat phase 1.'
  },
  B: {
    id: 'B',
    label: 'Tax Compliance Certificate only',
    short: 'TCC or TCL',
    needsGrade: false,
    needsStartup: false,
    summary: 'Clear the most common rejection cause before anything else.',
    completion:
      'A TCC is time limited. An expired certificate disqualifies a bid before it is read. Diarise the expiry date you entered and renew at least three weeks before it lapses.'
  },
  C: {
    id: 'C',
    label: 'PPC Goods and Services supplier',
    short: 'Goods and Services',
    needsGrade: false,
    needsStartup: true,
    summary:
      'Register the business to supply goods or services to government, with no PPC registration fee.',
    completion:
      'Your certificate is issued on confirmation and carries no PPC registration fee. Download it, keep the PDF with your statutory folder, and check the approved categories match what you actually supply. If a tender needs a category you did not select, apply to add it before you bid.'
  },
  D: {
    id: 'D',
    label: 'PPC Works contractor',
    short: 'Works',
    needsGrade: true,
    needsStartup: true,
    summary:
      'Register for Works categories at a grade that matches your staff, projects and financial statements.',
    completion:
      'Your certificate is valid for 3 years once the fee clears. Keep the payment receipt, the confirmation email and the certificate together. Watch the 3x ceiling: active works plus a new bid cannot exceed three times your grade ceiling.'
  },
  E: {
    id: 'E',
    label: 'Consultant or professional services',
    short: 'Consultant',
    needsGrade: false,
    needsStartup: true,
    summary:
      'Register through the Goods and Services route with credentials, CVs and client references.',
    completion:
      "Your certificate is issued on confirmation and carries no PPC registration fee. Keep each named professional's CV and certified credential with the client references. A clarification request usually asks for the same reference again."
  }
};

/* Fee figures are verified against the current PPC schedule only where
   verified is true. Grade 4 and Grade 5 are deliberately left unverified
   until the operator confirms the current amounts. */
export const GRADES = {
  1: {
    id: '1',
    label: 'Grade 1',
    ceiling: 'No upper limit. Exempt from the 3x cap.',
    staff: 'Professional, Technical and Supervisory staff per category.',
    financial: 'Audited financial statements, typically three years.',
    projects: 'At least two completed projects in the last 10 years per category.',
    fee: 120000,
    feeVerified: true,
    validity: '3 years'
  },
  2: {
    id: '2',
    label: 'Grade 2',
    ceiling: 'Active works plus a new bid cannot exceed 3x the Grade 2 ceiling.',
    staff: 'Professional, Technical and Supervisory staff per category.',
    financial: 'Audited financial statements, typically three years.',
    projects: 'At least two completed projects in the last 10 years per category.',
    fee: 120000,
    feeVerified: true,
    validity: '3 years'
  },
  3: {
    id: '3',
    label: 'Grade 3',
    ceiling: 'Active works plus a new bid cannot exceed 3x the Grade 3 ceiling.',
    staff: 'Professional, Technical and Supervisory staff as the category requires.',
    financial: 'Audited financial statements, typically three years.',
    projects: 'At least two completed projects in the last 10 years per category.',
    fee: 60000,
    feeVerified: true,
    validity: '3 years'
  },
  4: {
    id: '4',
    label: 'Grade 4',
    ceiling: 'Active works plus a new bid cannot exceed 3x the Grade 4 ceiling.',
    staff: 'Technical and Supervisory staff per category.',
    financial: 'Audited financial statements where the form requires them.',
    projects: 'At least two completed projects in the last 10 years per category.',
    fee: null,
    feeVerified: false,
    validity: '3 years'
  },
  5: {
    id: '5',
    label: 'Grade 5',
    ceiling: 'Active works plus a new bid cannot exceed 3x the Grade 5 ceiling.',
    staff: 'Supervisory and trade competence for the categories you select.',
    financial: 'The financial records the form asks for, including turnover.',
    projects: 'Relevant completed small works, with client contacts and dates.',
    fee: null,
    feeVerified: false,
    validity: '3 years'
  }
};

export const GRADE_ORDER = ['1', '2', '3', '4', '5'];

export function feeLabel(gradeId) {
  const g = GRADES[gradeId];
  if (!g) {
    return 'Check the current fee on gojep.gov.jm';
  }
  if (!g.feeVerified || !g.fee) {
    return 'Check the current fee on gojep.gov.jm';
  }
  return 'J$' + g.fee.toLocaleString('en-JM') + ' per approved category';
}

export function feeShort(gradeId) {
  const g = GRADES[gradeId];
  if (!g || !g.feeVerified || !g.fee) {
    return 'Check fee';
  }
  return 'J$' + g.fee.toLocaleString('en-JM');
}

const JP_LINE =
  'Requires a JP or Notary to witness your signature on the same date you sign. Notary Public is acceptable if you prefer.';

function item(id, title, description, opts) {
  const o = opts || {};
  return {
    id: id,
    title: title,
    description: description,
    tags: o.tags || [],
    satisfiedBy: o.satisfiedBy || null,
    requirement: o.requirement || 'required',
    condition: o.condition || '',
    documentSlot: o.documentSlot || '',
    helpText: o.helpText || ''
  };
}

function gojepPhase(order) {
  return {
    id: 'gojep.p1',
    track: 'ALL',
    order: order,
    title: 'Create and activate your GOJEP supplier account',
    subtitle: 'Register on gojep.gov.jm and unlock the PPC module.',
    plainEnglish:
      'GOJEP is the front door. PPC is the licensing office inside it. Registration sends a transaction code to your email. Until you enter that code and accept the user agreement, the PPC menu stays hidden.',
    items: [
      item(
        'p1_reg',
        'Complete the three step supplier self registration',
        'Click Register as a Supplier on gojep.gov.jm. Use your exact registered business name, TRN, address and Supplier Administrator details.',
        {
          tags: ['gojep.gov.jm', 'Exact legal name'],
          satisfiedBy: 'gojep',
          documentSlot: 'gojep_registration'
        }
      ),
      item(
        'p1_code',
        'Retrieve the email transaction code',
        'The code arrives within minutes. If it is not in your inbox after five minutes, check spam or junk.',
        { tags: ['Email verification'], satisfiedBy: 'gojep' }
      ),
      item(
        'p1_terms',
        'Accept the GOJEP user agreement',
        'Sign in, enter the transaction code if prompted, and accept the agreement. PPC Administration only appears after this.',
        { tags: ['Required to unlock PPC'], satisfiedBy: 'gojep' }
      )
    ],
    rulesTable: null,
    afterNote:
      'Log in once more on a desktop browser and confirm PPC Administration appears on the left menu. If it does not, the user agreement was never accepted. Re-accept it before you pay anyone or start an application.',
    estimatedMinutes: 30
  };
}

function statutoryPhase(order) {
  return {
    id: 'statutory.p2',
    track: 'ALL',
    order: order,
    title: 'Statutory, tax and JP witnessed legal documents',
    subtitle: 'COJ, TAJ and sworn declaration forms, inside strict expiry windows.',
    plainEnglish:
      'PPC rejects more applications over expired dates and improper JP witnessing than anything else. Certified copies must be stamped within six months, a company status letter must be under two months old, and the declaration forms must be signed by you and the JP on the same day.',
    items: [
      item(
        'p2_tcc',
        'Download an active TCC or TCL printout showing the expiry date',
        'The business name and TRN must match your GOJEP account character for character.',
        { tags: ['TAJ', 'Must be unexpired'], satisfiedBy: 'tcc', documentSlot: 'tcc' }
      ),
      item(
        'p2_coj',
        'Gather certified business registration and a current COJ status letter',
        'Companies need a certified certificate of incorporation and a status letter dated within two months. Sole traders and partnerships need a certified business name certificate and photo ID.',
        {
          tags: ['Status letter under 2 months', 'Certified copy under 6 months'],
          satisfiedBy: 'coj',
          documentSlot: 'coj'
        }
      ),
      item(
        'p2_dec',
        'Execute Declaration Forms 1 and 2 before a JP or Notary',
        'Download both forms from GOJEP under Information Area, Legal Forms. Form 1 is per person. Form 2 is one per business entity. ' +
          JP_LINE +
          ' Both forms expire three months after the witnessed date.',
        {
          tags: ['Same day JP date', 'Expires in 3 months'],
          satisfiedBy: 'declarations',
          documentSlot: 'declarations'
        }
      ),
      item(
        'p2_gov',
        'Check the government employment conflict rule',
        'If any owner, director or listed staff member is employed by the Government of Jamaica, attach written permission from the relevant Permanent Secretary.',
        {
          tags: ['Conditional'],
          requirement: 'conditional',
          condition: 'Only if any owner, director or listed staff member is a public officer.'
        }
      )
    ],
    rulesTable: {
      headers: ['Document', 'Who signs or issues it', 'Validity window'],
      rows: [
        ['TCC or TCL', 'Tax Administration Jamaica', 'Active future expiry date, exact legal name'],
        [
          'COJ status letter',
          'Companies Office of Jamaica',
          'Dated no more than 2 months before submission'
        ],
        [
          'Certificate of incorporation or business name',
          'COJ, certified by JP or Notary',
          'Certified within 6 months, or present the original'
        ],
        [
          'Declaration Form 1',
          'Every director, secretary, partner or sole trader, plus JP or Notary',
          'Signed on the same date, valid 3 months'
        ],
        [
          'Declaration Form 2',
          'One director, partner or sole trader for the business, plus JP or Notary',
          'Signed on the same date, valid 3 months'
        ]
      ]
    },
    afterNote:
      'Put every original in one folder and keep it together: TCC, COJ status letter, certified registration and both declaration forms. You will need the same documents at submission, at any clarification stage and at a site visit. Do not send your only originals anywhere. Note the witnessed date now, because the declaration forms expire three months after it.',
    estimatedMinutes: 180
  };
}

function profilePhase(order) {
  return {
    id: 'profile.p4',
    track: 'ALL',
    order: order,
    title: 'Complete the My PPC Profile tabs and submit',
    subtitle: 'Fill all five profile tabs, then generate the application report.',
    plainEnglish:
      'Before you apply, GOJEP requires five tabs under My PPC Profile. Save each tab on its own so the numbers, projects and staff records pull into the application form.',
    items: [
      item(
        'p4_genop',
        'Fill and save the General and Operational tabs',
        'Enter the date of registration, website, GCT number if applicable, insurance and references, years in business, headcount and any affiliated businesses.',
        { tags: ['My PPC Profile', 'Save each tab'] }
      ),
      item(
        'p4_finprojpers',
        'Fill and save the Financial, Projects and Personnel tabs',
        'Upload financial statements, log past projects with client details, and add each key staff member with TRN, identification, experience, qualifications and licences.',
        { tags: ['All five tabs required'] }
      ),
      item(
        'p4_apply',
        'Run Apply for a New Registration and attach every document',
        'Choose the registration type, select your categories, attach each PDF with a clear label, then click Generate Application Report and Save.',
        { tags: ['Generate report', 'Final submission'], documentSlot: 'application_report' }
      )
    ],
    rulesTable: null,
    afterNote:
      'Save the generated Application Report as a PDF and keep it with your statutory folder. It records exactly what you submitted, and it is what you check against if PPC asks for a correction.',
    estimatedMinutes: 120
  };
}

function assessmentPhase(order, trackId, gradeId) {
  const isWorks = trackId === 'D';
  const fee = isWorks ? feeLabel(gradeId) : 'No PPC registration fee';
  return {
    id: 'assess.p5',
    track: 'ALL',
    order: order,
    title: 'Assessment, possible site visit, confirmation and certificate',
    subtitle: isWorks
      ? 'Answer clarification notes, prepare originals, confirm and pay.'
      : 'Answer clarification notes, prepare originals, confirm and download.',
    plainEnglish:
      'Submitting is not the last click. An assessment officer reviews the file, may ask for missing details inside GOJEP, and may schedule a site visit. Once approved, you must confirm before the certificate is issued.',
    items: [
      item(
        'p5_notes',
        'Monitor the transaction notes and respond before the deadline',
        'Check your email and the Notes tab regularly. Answer a clarification request before its deadline or the application can expire.',
        { tags: ['Watch deadlines', 'GOJEP notes'] }
      ),
      item(
        'p5_site',
        'Keep originals ready for a business verification visit',
        'Keep original certificates, identification, signed declaration forms and staff records at the registered address.',
        { tags: ['Site visits', 'Keep originals'] }
      ),
      item(
        'p5_confirm',
        'Accept the Request for Confirmation and complete payment',
        isWorks
          ? 'Open Request for Confirmation, check the approved categories and grade, then confirm. Confirmation routes you to Payments. The certificate becomes valid only after the fee clears. Fee: ' +
              fee +
              '.'
          : 'Open Request for Confirmation, check the approved categories, then confirm. Goods and Services carries no registration fee, so the certificate generates immediately.',
        { tags: ['Request for Confirmation', fee], documentSlot: 'certificate' }
      )
    ],
    rulesTable: isWorks
      ? {
          headers: ['Grade', 'Fee per approved category', 'Validity'],
          rows: GRADE_ORDER.map(function (g) {
            return [GRADES[g].label, feeLabel(g), GRADES[g].validity];
          })
        }
      : {
          headers: ['Track', 'PPC registration fee', 'Validity'],
          rows: [['Goods and Services', 'None', 'Per the certificate issued on confirmation']]
        },
    afterNote: isWorks
      ? 'Pay through the route PPC gives you and keep the receipt. The certificate only becomes valid after payment clears. If you upload a manual receipt, check the payment appears against the application before you assume it is done.'
      : 'Download the certificate and keep it with the application report. Check that every approved category is listed. If a category is missing, ask PPC to correct it before you bid.',
    estimatedMinutes: 60
  };
}

function goodsScopePhase(order) {
  return {
    id: 'goods.p3',
    track: 'C',
    order: order,
    title: 'Category scope and proof of supply',
    subtitle: 'Select only what you can evidence today.',
    plainEnglish:
      'PPC approves categories, not the whole business. A broad list with thin evidence slows the assessment and can leave you registered for less than you need.',
    items: [
      item(
        'c3_cats',
        'Select only the categories you genuinely supply',
        'Every category you select must be backed by evidence. Start with the categories that produce most of your revenue.',
        { tags: ['Category scope'] }
      ),
      item(
        'c3_proof',
        'Attach proof of supply for each category',
        'Distributorship letters, catalogues, service agreements or past invoices. One strong document per category beats ten weak ones.',
        { tags: ['Proof of supply'], documentSlot: 'category_evidence' }
      ),
      item(
        'c3_fin',
        'Prepare financial records if the business is incorporated',
        'Limited companies upload current financial statements or audited accounts where the form requires them. Sole traders and partnerships enter the business figures the form asks for.',
        { tags: ['Financial tab'] }
      )
    ],
    rulesTable: null,
    afterNote:
      'Keep one folder per category with the proof you attached. If PPC queries a category you will answer with the same document, and a site visit may ask to see the original.',
    estimatedMinutes: 90
  };
}

function worksScopePhase(order, gradeId, startup) {
  const g = GRADES[gradeId];
  const startupLine = startup
    ? 'Because you selected startup or new applicant, PPC caps your Works application at a maximum of four categories. Selecting more blocks the application.'
    : 'As an established applicant you may apply across multiple categories, provided each one is backed by staff, completed projects and financial capacity.';
  return {
    id: 'works.p3',
    track: 'D',
    order: order,
    title: 'Category scope, staff and financial readiness (' + g.label + ')',
    subtitle: startupLine,
    plainEnglish:
      'PPC approves a grade and a set of categories. Your staff, completed projects and financial statements must support both. The evidence bar rises with the grade.',
    items: [
      item(
        'd3_cats',
        'Select categories inside the startup cap',
        startup
          ? 'A startup or new applicant may apply for a maximum of four Works categories out of the total available. If you select more than four, PPC will not accept the application.'
          : 'Select only categories backed by staff and completed projects. There is no startup cap on an established applicant.',
        { tags: [startup ? 'Max 4 categories' : 'Category scope'] }
      ),
      item(
        'd3_proj',
        'Document at least two completed projects in the last 10 years per category',
        'Use completion certificates, final payment certificates or signed client references. The work must match the category you select.',
        { tags: ['10 year window', 'Two projects minimum'], documentSlot: 'project_evidence' }
      ),
      item(
        'd3_staff',
        'Assemble the Professional, Technical and Supervisory staff evidence',
        g.staff +
          ' Each named person needs a resume, a certified qualification and a signed Staff Certification and Authorisation Form. One person can be affiliated with a maximum of five PPC registered Works contractors.',
        { tags: ['P/T/S staff', 'Max 5 firms per staff'], documentSlot: 'staff_evidence' }
      ),
      item(
        'd3_org',
        'Draw the organisational chart',
        'Show who reports to whom and where each named Professional, Technical and Supervisory member sits.',
        { tags: ['Org chart'] }
      ),
      item('d3_fin', 'Prepare the financial statements for this grade', g.financial, {
        tags: ['Financial tab'],
        documentSlot: 'financial_statements'
      }),
      item(
        'd3_staffreuse',
        'Check staff are not over the five firm limit',
        'If a staff member already appears on five Works applications, PPC will reject the sixth. Confirm their current affiliations before you submit.',
        { tags: ['Affiliation check'] }
      )
    ],
    rulesTable: {
      headers: ['Grade', 'Fee per approved category', 'Ceiling rule'],
      rows: GRADE_ORDER.map(function (id) {
        return [GRADES[id].label, feeLabel(id), GRADES[id].ceiling];
      })
    },
    afterNote:
      'Do not submit until the staff forms are signed and the project evidence matches the categories. A missing signature or a project outside the 10 year window is the most common reason a Works application is returned.',
    estimatedMinutes: 240
  };
}

function consultantScopePhase(order) {
  return {
    id: 'consult.p3',
    track: 'E',
    order: order,
    title: 'Service categories, credentials and references',
    subtitle: 'Register through the Goods and Services route with evidence of comparable work.',
    plainEnglish:
      'There is no separate government process for consultants. You register through Goods and Services and prove the people, credentials and references behind each service category.',
    items: [
      item(
        'e3_cats',
        'Confirm the service categories you can evidence',
        'Select the categories your clients can confirm. A category with no reference is a category you cannot defend.',
        { tags: ['Goods and Services route'] }
      ),
      item(
        'e3_reg',
        'Attach current professional registration or a practising certificate',
        'Only where the field is regulated. An unregulated field needs no certificate.',
        {
          tags: ['Conditional'],
          requirement: 'conditional',
          condition: 'Only if the service category is a regulated profession.'
        }
      ),
      item(
        'e3_cv',
        'Provide one CV per named professional with certified academic credentials',
        'Each CV names the person, their qualification and the work they will do on the contract.',
        { tags: ['Personnel tab'], documentSlot: 'professional_cvs' }
      ),
      item(
        'e3_refs',
        'Collect two or more signed client references for comparable work in the last five years',
        'Each reference names the client, the work, the value and the dates. A reference that cannot be checked is not evidence.',
        { tags: ['Client references'], documentSlot: 'client_references' }
      ),
      item(
        'e3_insurance',
        'Check professional indemnity cover only where the category requires it',
        'Do not buy cover for a category that does not ask for it.',
        {
          tags: ['Conditional'],
          requirement: 'conditional',
          condition: 'Only if the category requires professional indemnity cover.'
        }
      )
    ],
    rulesTable: null,
    afterNote:
      'Keep the signed references and certified credentials together. A clarification request usually asks for the same reference again, and a site visit may ask the named professional to attend.',
    estimatedMinutes: 120
  };
}

function tccTrackPhases() {
  return [
    {
      id: 'tax.p1',
      track: 'B',
      order: 1,
      title: 'Confirm your tax position with TAJ',
      subtitle: 'Name, returns, payroll and arrears, in that order.',
      plainEnglish:
        'Most PPC rejections start with tax. The name and TRN on your certificate must match your registration exactly, and every return must be filed.',
      items: [
        item(
          'b1_name',
          'Match the business name and TRN on TAJ records',
          'The name on your TAJ record must match your COJ registration and your GOJEP account character for character.',
          { tags: ['Exact legal name'], satisfiedBy: 'tcc' }
        ),
        item(
          'b1_returns',
          'File every outstanding return',
          'An unfiled return blocks a clean certificate even when you owe nothing.',
          { tags: ['TAJ'], satisfiedBy: 'tcc' }
        ),
        item(
          'b1_payroll',
          'Bring payroll obligations current if you employ staff',
          'PAYE, NIS and NHT must be current. Arrears show up on the compliance check.',
          { tags: ['PAYE, NIS, NHT'], satisfiedBy: 'tcc' }
        ),
        item(
          'b1_arrears',
          'Clear arrears or put a written arrangement in place',
          'A written arrangement with TAJ is acceptable. An informal promise is not.',
          { tags: ['Written arrangement'], satisfiedBy: 'tcc' }
        )
      ],
      rulesTable: null,
      afterNote:
        'Keep the TAJ receipt or arrangement letter with your records. You will need it if the certificate is queried, and it is the first document PPC asks for when a TCC looks wrong.',
      estimatedMinutes: 60
    },
    {
      id: 'tax.p2',
      track: 'B',
      order: 2,
      title: 'Apply, download and diarise the certificate',
      subtitle: 'The expiry date decides whether your bid is read.',
      plainEnglish:
        'The certificate is time limited. The date on the printout is the date that decides whether your bid is read.',
      items: [
        item(
          'b2_apply',
          'Apply for the TCC or TCL',
          'Apply through TAJ online or at a tax office. The certificate is issued against the entity, not the individual.',
          { tags: ['TAJ'], satisfiedBy: 'tcc', documentSlot: 'tcc' }
        ),
        item(
          'b2_check',
          'Check the date, name and TRN on the printout',
          'Correct any mismatch before you upload it anywhere. A corrected certificate is faster than a rejected bid.',
          { tags: ['Check before upload'], satisfiedBy: 'tcc' }
        ),
        item(
          'b2_upload',
          'Upload it to GOJEP if you hold an account',
          'Keep the certificate in your GOJEP supplier profile so tender submissions can attach the current copy.',
          { tags: ['GOJEP'], satisfiedBy: 'tcc' }
        ),
        item(
          'b2_diary',
          'Diarise the expiry date and renew early',
          'Set a reminder at least three weeks before expiry. Renewal is not instant.',
          {
            tags: ['Renewal reminder'],
            requirement: 'conditional',
            condition: 'Do this whenever you hold a certificate, including one you already have.'
          }
        )
      ],
      rulesTable: null,
      afterNote:
        'An expired TCC disqualifies a bid before it is read. Put the expiry date in your phone calendar now, and renew at least three weeks before it lapses.',
      estimatedMinutes: 45
    }
  ];
}

function gojepOnlyPhases() {
  return [
    gojepPhase(1),
    {
      id: 'gojep.p2',
      track: 'A',
      order: 2,
      title: 'Get bid ready without PPC registration',
      subtitle: 'A current TCC, the threshold and the right tender alerts.',
      plainEnglish:
        'Below the PPC threshold you can bid with a GOJEP account and a current TCC. Above it, PPC registration is mandatory.',
      items: [
        item(
          'a2_tcc',
          'Keep an unexpired TCC in your exact legal name',
          'A bid with an expired or mismatched TCC is disqualified before it is read.',
          { tags: ['TAJ'], satisfiedBy: 'tcc', documentSlot: 'tcc' }
        ),
        item(
          'a2_threshold',
          'Know where the PPC threshold sits',
          'PPC registration is mandatory at or above J$2 million, or the current threshold set by the Ministry of Finance. Check the current figure before you bid.',
          { tags: ['J$2 million threshold'] }
        ),
        item(
          'a2_cpv',
          'Set CPV codes so relevant tenders reach you',
          'Choose the CPV codes that match what you supply. Wrong codes mean the tender alerts never arrive.',
          { tags: ['Tender alerts'] }
        ),
        item(
          'a2_tender',
          'Download tender documents and register interest properly',
          'Download from the tender notice, read the submission instructions, and register interest where the notice asks for it.',
          { tags: ['GOJEP tenders'] }
        )
      ],
      rulesTable: null,
      afterNote:
        'This path does not permit bidding above the PPC threshold. If a tender you want sits above it, switch to Goods and Services or Works. Your GOJEP account and TCC carry over, so you will not repeat phase 1.',
      estimatedMinutes: 45
    }
  ];
}

function buildTrack(trackId, gradeId, startup) {
  if (trackId === 'A') {
    return gojepOnlyPhases();
  }
  if (trackId === 'B') {
    return tccTrackPhases();
  }
  if (trackId === 'C') {
    return [
      gojepPhase(1),
      statutoryPhase(2),
      goodsScopePhase(3),
      profilePhase(4),
      assessmentPhase(5, 'C')
    ];
  }
  if (trackId === 'D') {
    const g = gradeId || '4';
    return [
      gojepPhase(1),
      statutoryPhase(2),
      worksScopePhase(3, g, startup !== false),
      profilePhase(4),
      assessmentPhase(5, 'D', g)
    ];
  }
  if (trackId === 'E') {
    return [
      gojepPhase(1),
      statutoryPhase(2),
      consultantScopePhase(3),
      profilePhase(4),
      assessmentPhase(5, 'E')
    ];
  }
  return [];
}

/* Resolve the phase list for one applicant. Grade only matters on Works. */
export function resolvePhases(trackId, gradeId, startup) {
  return buildTrack(trackId, gradeId, startup);
}

/* The full client payload. Works carries one phase list per grade so a
   grade change does not need a round trip. */
export function contentPayload() {
  const tracks = {};
  Object.keys(TRACKS).forEach(function (id) {
    const t = TRACKS[id];
    if (id === 'D') {
      const variants = {};
      GRADE_ORDER.forEach(function (g) {
        variants[g] = buildTrack('D', g, true);
      });
      tracks[id] = Object.assign({}, t, { variants: variants, phases: variants['4'] });
    } else {
      tracks[id] = Object.assign({}, t, { phases: buildTrack(id, null, true) });
    }
  });
  return {
    version: CONTENT_VERSION,
    verifiedOn: VERIFIED_ON,
    holdings: HOLDINGS,
    tracks: tracks,
    grades: GRADES,
    gradeOrder: GRADE_ORDER
  };
}

/* Completion rules shared by the API and the page. The client mirrors this
   small function; item ids are the contract between both sides. */
export function isItemDone(item, state) {
  if (!state || !state.checked) {
    return false;
  }
  return !!state.checked[item.id];
}

export function phaseDone(phase, state) {
  const required = phase.items.filter(function (i) {
    return i.requirement !== 'conditional';
  });
  return required.every(function (i) {
    return isItemDone(i, state);
  });
}

export function phaseProgress(phases, state) {
  let total = 0;
  let done = 0;
  let phasesDone = 0;
  phases.forEach(function (phase) {
    const required = phase.items.filter(function (i) {
      return i.requirement !== 'conditional';
    });
    total += required.length;
    const checked = required.filter(function (i) {
      return isItemDone(i, state);
    }).length;
    done += checked;
    if (required.length && checked === required.length) {
      phasesDone += 1;
    }
  });
  return {
    total: total,
    done: done,
    phasesDone: phasesDone,
    phasesTotal: phases.length,
    percent: total ? Math.round((done / total) * 100) : 0
  };
}
