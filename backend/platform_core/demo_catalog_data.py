# ruff: noqa: E501
"""Original medical and dental educational content for the Lock-in Demo track.

Contains four representative subjects (Human Anatomy & Neuroanatomy, Medical
Physiology, Dental Histology & Oral Biology, Clinical Pharmacology), each with:
- Two 6-page original educational PDF study sheets.
- Normal MCQ (single_choice) and True/False (true_false) questions across
  Easy, Medium, and Hard difficulties with clinical explanations.
- Written assessment questions with reference answers and grading rubrics.
- Active Study checkpoint and final-exam question sets.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class DemoQuestionSpec:
    slug: str
    question_type: str  # "single_choice" | "true_false"
    difficulty: str  # "easy" | "medium" | "hard"
    source_kind: str  # "ai-sheet" | "exam"
    source_page: int
    topic: str
    prompt: str
    options: tuple[tuple[str, bool], ...]
    explanation: str


@dataclass(frozen=True)
class DemoWrittenSpec:
    kind: str  # WrittenQuestion.Kind: "explain" | "enumerate" | "complete"
    exam_kind: str  # WrittenExam item kind: "discuss" | "mention" | "complete"
    response_slots: int
    prompt: str
    reference_answer: str
    rubric: tuple[tuple[str, int, tuple[str, ...]], ...]


@dataclass(frozen=True)
class DemoSheetSpec:
    slug: str
    file_name: str
    title: str
    summary: str
    position: int
    pages: tuple[tuple[str, tuple[str, ...]], ...]
    questions: tuple[DemoQuestionSpec, ...]


@dataclass(frozen=True)
class DemoSubjectSpec:
    slug: str
    material_slug: str
    title: str
    description: str
    position: int
    final_exam_title: str
    written_exam_title: str
    sheets: tuple[DemoSheetSpec, ...]
    written_questions: tuple[DemoWrittenSpec, ...]


def _escape_pdf_text(text: str) -> str:
    cleaned = text.encode("latin-1", "replace").decode("latin-1")
    return cleaned.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def _wrap_line(text: str, max_chars: int = 76) -> list[str]:
    words = text.split()
    lines: list[str] = []
    current = ""
    for word in words:
        candidate = f"{current} {word}".strip()
        if len(candidate) <= max_chars:
            current = candidate
        else:
            if current:
                lines.append(current)
            current = word
    if current:
        lines.append(current)
    return lines or [""]


def build_educational_pdf(
    *, subject_title: str, sheet_title: str, pages: tuple[tuple[str, tuple[str, ...]], ...]
) -> bytes:
    """Build a valid, readable multi-page PDF document containing original lecture notes."""
    page_count = len(pages)
    kids = " ".join(f"{3 + index * 2} 0 R" for index in range(page_count))
    objects: list[bytes] = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        f"<< /Type /Pages /Kids [{kids}] /Count {page_count} >>".encode("ascii"),
    ]
    font_regular_ref = 3 + page_count * 2
    font_bold_ref = font_regular_ref + 1

    for index, (heading, paragraphs) in enumerate(pages):
        content_ref = 4 + index * 2
        ops: list[str] = [
            "BT",
            f"/F2 10 Tf 54 795 Td ({_escape_pdf_text(f'Lock-in Demo  |  {subject_title}')}) Tj",
            f"/F2 18 Tf 0 -26 Td ({_escape_pdf_text(sheet_title)}) Tj",
            f"/F2 14 Tf 0 -28 Td ({_escape_pdf_text(f'Section {index + 1}: {heading}')}) Tj",
            "/F1 11 Tf 0 -12 Td () Tj",
        ]
        for paragraph in paragraphs:
            wrapped = _wrap_line(paragraph, 78)
            for line_idx, line in enumerate(wrapped):
                dy = -18 if line_idx == 0 else -15
                ops.append(f"0 {dy} Td ({_escape_pdf_text(line)}) Tj")
            ops.append("0 -6 Td () Tj")
        ops.append("ET")
        footer = (
            f"BT /F1 9 Tf 54 42 Td "
            f"({_escape_pdf_text(f'Lock-in Demo Educational Sheet  -  Page {index + 1} of {page_count}')}) Tj ET"
        )
        stream = ("\n".join(ops) + "\n" + footer + "\n").encode("latin-1", "replace")
        objects.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
            f"/Resources << /Font << /F1 {font_regular_ref} 0 R /F2 {font_bold_ref} 0 R >> >> "
            f"/Contents {content_ref} 0 R >>".encode("ascii")
        )
        objects.append(
            b"<< /Length "
            + str(len(stream)).encode("ascii")
            + b" >>\nstream\n"
            + stream
            + b"endstream"
        )

    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")

    document = bytearray(b"%PDF-1.4\n")
    offsets: list[int] = []
    for number, value in enumerate(objects, 1):
        offsets.append(len(document))
        document.extend(f"{number} 0 obj\n".encode("ascii") + value + b"\nendobj\n")
    xref = len(document)
    document.extend(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode("ascii"))
    for offset in offsets:
        document.extend(f"{offset:010d} 00000 n \n".encode("ascii"))
    document.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode(
            "ascii"
        )
    )
    return bytes(document)


def _mcq(
    slug: str,
    difficulty: str,
    source_kind: str,
    source_page: int,
    topic: str,
    prompt: str,
    correct: str,
    distractors: tuple[str, str, str],
    explanation: str,
) -> DemoQuestionSpec:
    options = (
        (correct, True),
        (distractors[0], False),
        (distractors[1], False),
        (distractors[2], False),
    )
    return DemoQuestionSpec(
        slug=slug,
        question_type="single_choice",
        difficulty=difficulty,
        source_kind=source_kind,
        source_page=source_page,
        topic=topic,
        prompt=prompt,
        options=options,
        explanation=explanation,
    )


def _tf(
    slug: str,
    difficulty: str,
    source_kind: str,
    source_page: int,
    topic: str,
    prompt: str,
    is_true: bool,
    explanation: str,
) -> DemoQuestionSpec:
    return DemoQuestionSpec(
        slug=slug,
        question_type="true_false",
        difficulty=difficulty,
        source_kind=source_kind,
        source_page=source_page,
        topic=topic,
        prompt=prompt,
        options=(("True", is_true), ("False", not is_true)),
        explanation=explanation,
    )


DEMO_SUBJECTS: tuple[DemoSubjectSpec, ...] = (
    # ------------------------------------------------------------------
    # 1. Human Anatomy & Neuroanatomy
    # ------------------------------------------------------------------
    DemoSubjectSpec(
        slug="demo-anatomy",
        material_slug="demo-anatomy",
        title="Human Anatomy & Neuroanatomy",
        description="Cranial nerve pathways, skull foramina, brachial plexus organization, and peripheral nerve lesions.",
        position=1,
        final_exam_title="Human Anatomy & Neuroanatomy — Final Exam",
        written_exam_title="Human Anatomy & Neuroanatomy — Written Assessment",
        sheets=(
            DemoSheetSpec(
                slug="demo-anatomy-cranial-nerves",
                file_name="demo-anatomy-cranial-nerves.pdf",
                title="Cranial Nerves I–XII: Pathways & Clinical Lesions",
                summary="Exit foramina, brainstem nuclei, functional modalities, and high-yield clinical localization of cranial nerve palsies.",
                position=1,
                pages=(
                    (
                        "Overview & Skull Base Foramina",
                        (
                            "Twelve pairs of cranial nerves emerge from the forebrain and brainstem to innervate structures of the head, neck, and thoracoabdominal viscera.",
                            "CN I traverses the cribriform plate of the ethmoid bone, while CN II passes through the optic canal accompanied by the ophthalmic artery.",
                            "CN III, IV, V1, and VI enter the orbit through the superior orbital fissure. CN V2 exits via the foramen rotundum and CN V3 exits via the foramen ovale.",
                            "CN VII and VIII enter the internal acoustic meatus; CN IX, X, and XI exit through the jugular foramen; CN XII exits via the hypoglossal canal.",
                        ),
                    ),
                    (
                        "Ocular Motor Nerves (CN III, IV, VI)",
                        (
                            "The oculomotor nerve (CN III) innervates the levator palpebrae superioris, superior/medial/inferior recti, and inferior oblique, plus parasympathetic fibers from the Edinger-Westphal nucleus to the sphincter pupillae.",
                            "A complete CN III palsy produces ptosis, a 'down-and-out' gaze deviation, and mydriasis if superficial parasympathetic fibers are compressed by a posterior communicating artery aneurysm.",
                            "The trochlear nerve (CN IV) is the only cranial nerve exiting the dorsal brainstem and decussating completely; it innervates the superior oblique muscle.",
                            "The abducens nerve (CN VI) has a long intracranial course through Dorello's canal and innervates the lateral rectus; palsy causes horizontal diplopia worse on ipsilateral gaze.",
                        ),
                    ),
                    (
                        "Trigeminal Nerve (CN V)",
                        (
                            "CN V provides general somatic sensation to the face, cornea, oral cavity, and anterior two-thirds of the tongue, and branchial motor innervation to the muscles of mastication.",
                            "The corneal blink reflex depends on CN V1 (nasociliary branch) as the afferent limb and CN VII (orbicularis oculi) as the efferent limb.",
                            "The mandibular division (V3) is the only mixed branch of CN V; its inferior alveolar branch supplies mandibular teeth and exits the mental foramen as the mental nerve.",
                            "Clinical pearl: Unilateral V3 motor lesion causes the jaw to deviate toward the weak (ipsilateral) side due to unopposed action of the contralateral lateral pterygoid.",
                        ),
                    ),
                    (
                        "Facial (CN VII) & Vestibulocochlear (CN VIII) Nerves",
                        (
                            "CN VII supplies muscles of facial expression, stapedius, posterior digastric, and stylohyoid, as well as taste to the anterior two-thirds of the tongue via chorda tympani.",
                            "Parasympathetic fibers of CN VII travel via the greater petrosal nerve to the pterygopalatine ganglion (lacrimal gland) and via chorda tympani to the submandibular ganglion.",
                            "Upper motor neuron (UMN) facial lesions spare the forehead because the upper face receives bilateral corticobulbar input, whereas lower motor neuron (Bell palsy) affects both upper and lower face.",
                            "CN VIII mediates hearing and equilibrium; cerebellopontine angle schwannomas classically present with unilateral sensorineural hearing loss, tinnitus, and imbalance.",
                        ),
                    ),
                    (
                        "Lower Cranial Nerves (CN IX, X, XI, XII)",
                        (
                            "The glossopharyngeal nerve (CN IX) carries taste and general sensation from the posterior one-third of the tongue, mediates the afferent limb of the gag reflex, and innervates the stylopharyngeus.",
                            "The vagus nerve (CN X) provides the efferent limb of the gag reflex, innervates palatal, pharyngeal, and laryngeal muscles, and delivers parasympathetic output to thoracic and abdominal organs.",
                            "Unilateral CN X lesion causes uvular deviation away from the affected side because the intact levator veli palatini pulls the palate toward the healthy side.",
                            "The hypoglossal nerve (CN XII) innervates all intrinsic and extrinsic tongue muscles except palatoglossus (CN X); a unilateral LMN lesion causes tongue deviation toward the injured side.",
                        ),
                    ),
                    (
                        "Clinical Localization & Review Summary",
                        (
                            "Cavernous sinus syndrome can affect CN III, IV, V1, V2, and VI; CN VI is often affected first because it runs inside the sinus alongside the internal carotid artery.",
                            "Jugular foramen syndrome (Vernet syndrome) presents with hoarseness, dysphagia, loss of gag reflex, and sternocleidomastoid/trapezius weakness (CN IX, X, XI).",
                            "Review checklist: verify exit foramen, motor vs sensory vs parasympathetic component, reflex arc limbs, and direction of deviation for V3, X, and XII.",
                        ),
                    ),
                ),
                questions=(
                    _mcq(
                        "anat-cn-1",
                        "easy",
                        "ai-sheet",
                        1,
                        "Skull Foramina",
                        "Which cranial nerve exits the skull through the foramen ovale?",
                        "Mandibular nerve (CN V3)",
                        (
                            "Maxillary nerve (CN V2)",
                            "Facial nerve (CN VII)",
                            "Abducens nerve (CN VI)",
                        ),
                        "CN V3 exits through the foramen ovale, whereas V2 exits through the foramen rotundum.",
                    ),
                    _mcq(
                        "anat-cn-2",
                        "easy",
                        "ai-sheet",
                        2,
                        "Ocular Motor Nerves",
                        "Which cranial nerve innervates the superior oblique muscle of the eye?",
                        "Trochlear nerve (CN IV)",
                        (
                            "Oculomotor nerve (CN III)",
                            "Abducens nerve (CN VI)",
                            "Optic nerve (CN II)",
                        ),
                        "CN IV innervates the superior oblique muscle and is the only cranial nerve exiting dorsally.",
                    ),
                    _tf(
                        "anat-cn-3",
                        "easy",
                        "ai-sheet",
                        3,
                        "Trigeminal Reflex",
                        "The afferent limb of the corneal blink reflex is carried by the ophthalmic division of the trigeminal nerve (CN V1).",
                        True,
                        "CN V1 senses corneal touch and CN VII closes the eyelids via orbicularis oculi.",
                    ),
                    _tf(
                        "anat-cn-4",
                        "easy",
                        "exam",
                        5,
                        "Hypoglossal Nerve",
                        "All intrinsic and extrinsic muscles of the tongue are innervated by the hypoglossal nerve (CN XII).",
                        False,
                        "Palatoglossus is innervated by the vagus nerve (CN X), not CN XII.",
                    ),
                    _mcq(
                        "anat-cn-5",
                        "medium",
                        "ai-sheet",
                        4,
                        "Facial Nerve Lesions",
                        "A patient has right-sided lower facial droop but can wrinkle both sides of the forehead normally. Where is the lesion most likely located?",
                        "Left corticobulbar (upper motor neuron) tract",
                        (
                            "Right facial nerve in the stylomastoid foramen",
                            "Right facial motor nucleus in the pons",
                            "Left chorda tympani nerve",
                        ),
                        "Forehead sparing indicates a contralateral upper motor neuron lesion due to bilateral upper-face innervation.",
                    ),
                    _mcq(
                        "anat-cn-6",
                        "medium",
                        "ai-sheet",
                        5,
                        "Vagus Nerve",
                        "In a unilateral right vagus nerve (CN X) lesion, which direction does the uvula deviate on phonation?",
                        "To the left (away from the lesion)",
                        (
                            "To the right (toward the lesion)",
                            "Directly posteriorly",
                            "No deviation occurs",
                        ),
                        "The intact left levator veli palatini pulls the soft palate and uvula toward the normal side.",
                    ),
                    _tf(
                        "anat-cn-7",
                        "medium",
                        "exam",
                        2,
                        "Oculomotor Compression",
                        "Surgical compression of CN III by a posterior communicating artery aneurysm typically causes pupillary dilation early.",
                        True,
                        "Parasympathetic fibers travel superficially on CN III and are vulnerable to external compression.",
                    ),
                    _mcq(
                        "anat-cn-8",
                        "medium",
                        "exam",
                        4,
                        "Taste Innervation",
                        "Which branch of the facial nerve carries taste fibers from the anterior two-thirds of the tongue?",
                        "Chorda tympani",
                        (
                            "Greater petrosal nerve",
                            "Nerve to stapedius",
                            "Marginal mandibular branch",
                        ),
                        "Chorda tympani joins the lingual nerve to convey taste from the anterior two-thirds of the tongue.",
                    ),
                    _mcq(
                        "anat-cn-9",
                        "hard",
                        "ai-sheet",
                        6,
                        "Cavernous Sinus",
                        "Which cranial nerve runs freely within the lumen of the cavernous sinus lateral to the internal carotid artery rather than in its lateral wall?",
                        "Abducens nerve (CN VI)",
                        (
                            "Oculomotor nerve (CN III)",
                            "Trochlear nerve (CN IV)",
                            "Maxillary nerve (CN V2)",
                        ),
                        "CN VI travels inside the cavernous sinus adjacent to the ICA, making it the first nerve affected in cavernous sinus pathology.",
                    ),
                    _mcq(
                        "anat-cn-10",
                        "hard",
                        "exam",
                        3,
                        "Jaw Deviation",
                        "Following a unilateral injury to the left mandibular nerve (CN V3), what happens when the patient opens their mouth wide?",
                        "The mandible deviates to the left",
                        (
                            "The mandible deviates to the right",
                            "The jaw locks closed bilaterally",
                            "The uvula deviates to the left",
                        ),
                        "Unopposed contraction of the intact right lateral pterygoid pushes the chin toward the weak left side.",
                    ),
                    _tf(
                        "anat-cn-11",
                        "hard",
                        "ai-sheet",
                        6,
                        "Jugular Foramen Syndrome",
                        "A mass compressing the jugular foramen commonly produces ipsilateral weakness of the sternocleidomastoid and loss of the gag reflex.",
                        True,
                        "CN IX, X, and XI pass through the jugular foramen, causing Vernet syndrome when compressed.",
                    ),
                    _mcq(
                        "anat-cn-12",
                        "hard",
                        "exam",
                        4,
                        "Parasympathetic Ganglia",
                        "Preganglionic parasympathetic fibers in the greater petrosal nerve synapse in which ganglion to drive lacrimation?",
                        "Pterygopalatine ganglion",
                        ("Otic ganglion", "Submandibular ganglion", "Ciliary ganglion"),
                        "The greater petrosal nerve (CN VII) synapses in the pterygopalatine ganglion before reaching the lacrimal gland.",
                    ),
                ),
            ),
            DemoSheetSpec(
                slug="demo-anatomy-brachial-plexus",
                file_name="demo-anatomy-brachial-plexus.pdf",
                title="Brachial Plexus & Upper Limb Innervation",
                summary="Roots, trunks, divisions, cords, terminal branches, and classic peripheral nerve injury presentations.",
                position=2,
                pages=(
                    (
                        "Architecture of the Brachial Plexus (C5–T1)",
                        (
                            "The brachial plexus arises from the ventral rami of spinal nerves C5 through T1 and is organized sequentially into Roots, Trunks, Divisions, Cords, and Branches.",
                            "C5 and C6 unite to form the upper trunk; C7 continues as the middle trunk; C8 and T1 unite to form the lower trunk.",
                            "Each trunk splits into an anterior division (supplying flexor compartments) and a posterior division (supplying extensor compartments).",
                            "All three posterior divisions unite to form the posterior cord; anterior divisions of upper and middle trunks form the lateral cord; the anterior division of the lower trunk forms the medial cord.",
                        ),
                    ),
                    (
                        "Musculocutaneous & Axillary Nerves",
                        (
                            "The musculocutaneous nerve (C5–C7) arises from the lateral cord, pierces coracobrachialis, and innervates the anterior arm flexors (biceps brachii, brachialis, coracobrachialis).",
                            "Its sensory continuation is the lateral cutaneous nerve of the forearm.",
                            "The axillary nerve (C5–C6) arises from the posterior cord, winds around the surgical neck of the humerus through the quadrangular space, and supplies deltoid and teres minor.",
                            "Anterior shoulder dislocation or surgical neck fracture injures the axillary nerve, causing flattened deltoid contour and sensory loss over the regimental badge area.",
                        ),
                    ),
                    (
                        "Radial Nerve (C5–T1)",
                        (
                            "The radial nerve is the largest terminal branch of the posterior cord and supplies the entire posterior (extensor) compartment of the arm and forearm.",
                            "It runs in the radial (spiral) groove of the humeral shaft alongside the profunda brachii artery.",
                            "Midshaft humeral fracture injures the radial nerve in the spiral groove, causing wrist drop and loss of MCP extension while sparing triceps extension (whose branches arise proximally).",
                            "Distally, the posterior interosseous nerve supplies forearm extensors without cutaneous sensation.",
                        ),
                    ),
                    (
                        "Median Nerve (C5–T1)",
                        (
                            "The median nerve forms from lateral and medial cord roots and innervates most anterior forearm flexors plus the LOAF hand muscles (lumbricals 1–2, opponens pollicis, abductor pollicis brevis, flexor pollicis brevis).",
                            "It passes beneath the flexor retinaculum inside the carpal tunnel alongside nine flexor tendons.",
                            "Carpal tunnel syndrome compresses the median nerve distally, producing paresthesias over the palmar lateral 3.5 digits and thenar atrophy, while sparing the palmar cutaneous branch (which passes superficial to the retinaculum).",
                            "Proximal supracondylar humeral fracture causes 'hand of benediction' when attempting to make a fist.",
                        ),
                    ),
                    (
                        "Ulnar Nerve (C8–T1)",
                        (
                            "The ulnar nerve arises from the medial cord, passes posterior to the medial epicondyle in the cubital tunnel, and enters the hand via Guyon's canal.",
                            "It supplies flexor carpi ulnaris, the ulnar half of flexor digitorum profundus, and most intrinsic hand muscles (interossei, lumbricals 3–4, adductor pollicis, hypothenar muscles).",
                            "Distal ulnar nerve injury at the wrist produces a pronounced ulnar claw hand (hyperextension at MCP and flexion at IP joints of digits 4 and 5) — the 'ulnar paradox'.",
                            "Froment sign tests adductor pollicis weakness by observing compensatory thumb IP flexion via flexor pollicis longus.",
                        ),
                    ),
                    (
                        "Plexus Injuries: Erb-Duchenne & Klumpke Palsies",
                        (
                            "Erb-Duchenne palsy injures the upper trunk (C5–C6) due to excessive lateral neck traction, yielding the 'waiter's tip' posture: adducted, internally rotated arm with extended elbow and pronated forearm.",
                            "Klumpke palsy injures the lower trunk (C8–T1) from upward arm traction, causing total claw hand and potential Horner syndrome if T1 sympathetic fibers are avulsed.",
                            "Long thoracic nerve (C5–C7) injury paralyzes serratus anterior, resulting in medial winging of the scapula when pushing against a wall.",
                        ),
                    ),
                ),
                questions=(
                    _mcq(
                        "anat-bp-1",
                        "easy",
                        "ai-sheet",
                        1,
                        "Plexus Organization",
                        "Which divisions unite to form the posterior cord of the brachial plexus?",
                        "All three posterior divisions",
                        (
                            "Anterior divisions of upper and middle trunks",
                            "Anterior division of lower trunk only",
                            "Ventral rami of C5 and C6",
                        ),
                        "The posterior divisions of the upper, middle, and lower trunks combine to form the posterior cord.",
                    ),
                    _mcq(
                        "anat-bp-2",
                        "easy",
                        "ai-sheet",
                        2,
                        "Axillary Nerve",
                        "Fracture of the surgical neck of the humerus most commonly injures which nerve?",
                        "Axillary nerve",
                        ("Radial nerve", "Ulnar nerve", "Musculocutaneous nerve"),
                        "The axillary nerve wraps closely around the surgical neck of the humerus.",
                    ),
                    _tf(
                        "anat-bp-3",
                        "easy",
                        "ai-sheet",
                        3,
                        "Radial Nerve",
                        "A midshaft humeral fracture in the spiral groove typically causes wrist drop.",
                        True,
                        "The radial nerve runs in the spiral groove and innervates the wrist extensors.",
                    ),
                    _tf(
                        "anat-bp-4",
                        "easy",
                        "exam",
                        6,
                        "Long Thoracic Nerve",
                        "Injury to the long thoracic nerve causes paralysis of the serratus anterior and winging of the scapula.",
                        True,
                        "Serratus anterior holds the medial border of the scapula against the thoracic wall.",
                    ),
                    _mcq(
                        "anat-bp-5",
                        "medium",
                        "ai-sheet",
                        4,
                        "Carpal Tunnel",
                        "Why is sensation over the central palm usually spared in carpal tunnel syndrome?",
                        "The palmar cutaneous branch of the median nerve passes superficial to the flexor retinaculum",
                        (
                            "The ulnar nerve supplies the entire palm",
                            "The radial nerve supplies the thenar eminence",
                            "Sensory fibers are deeper than motor fibers in the tunnel",
                        ),
                        "The palmar cutaneous branch arises proximal to the wrist and travels above the transverse carpal ligament.",
                    ),
                    _mcq(
                        "anat-bp-6",
                        "medium",
                        "ai-sheet",
                        5,
                        "Ulnar Nerve",
                        "A positive Froment sign demonstrates weakness of which muscle?",
                        "Adductor pollicis",
                        ("Abductor pollicis brevis", "Opponens pollicis", "Flexor pollicis longus"),
                        "Weakness of ulnar-innervated adductor pollicis forces substitution by median-innervated flexor pollicis longus.",
                    ),
                    _tf(
                        "anat-bp-7",
                        "medium",
                        "exam",
                        3,
                        "Triceps Sparing",
                        "In a midshaft humeral fracture affecting the radial nerve, elbow extension by the triceps brachii is usually preserved.",
                        True,
                        "Motor branches to the triceps arise proximal to the spiral groove.",
                    ),
                    _mcq(
                        "anat-bp-8",
                        "medium",
                        "exam",
                        6,
                        "Upper Trunk Injury",
                        "Excessive traction separating the head and shoulder during difficult delivery causes Erb-Duchenne palsy affecting which roots?",
                        "C5–C6",
                        ("C7–C8", "C8–T1", "C3–C4"),
                        "Upper trunk (C5–C6) injury impairs deltoid, supraspinatus, infraspinatus, biceps, and brachioradialis.",
                    ),
                    _mcq(
                        "anat-bp-9",
                        "hard",
                        "ai-sheet",
                        5,
                        "Ulnar Paradox",
                        "Why is clawing of the 4th and 5th fingers more severe after a distal ulnar nerve injury at the wrist than after a proximal injury at the elbow?",
                        "Flexor digitorum profundus to digits 4 and 5 remains intact in a distal lesion, increasing IP flexion",
                        (
                            "Lumbricals 1 and 2 are paralyzed only at the wrist",
                            "Interossei are innervated only proximally",
                            "Extensor digitorum is paralyzed at the elbow",
                        ),
                        "Preserved FDP pulls the distal interphalangeal joints into stronger flexion when lumbricals 3–4 are paralyzed.",
                    ),
                    _mcq(
                        "anat-bp-10",
                        "hard",
                        "exam",
                        6,
                        "Klumpke Palsy",
                        "Lower trunk (C8–T1) avulsion may be accompanied by ipsilateral ptosis, miosis, and anhidrosis because of injury to which fibers?",
                        "T1 preganglionic sympathetic fibers",
                        (
                            "C5 phrenic nerve fibers",
                            "C6 dorsal root ganglion",
                            "Vagus nerve parasympathetic fibers",
                        ),
                        "Preganglionic sympathetic fibers to the superior cervical ganglion exit via the T1 ventral root.",
                    ),
                    _tf(
                        "anat-bp-11",
                        "hard",
                        "ai-sheet",
                        2,
                        "Musculocutaneous Nerve",
                        "The musculocutaneous nerve pierces the coracobrachialis muscle before descending between biceps brachii and brachialis.",
                        True,
                        "Piercing coracobrachialis is a classic anatomical landmark for the musculocutaneous nerve.",
                    ),
                    _mcq(
                        "anat-bp-12",
                        "hard",
                        "exam",
                        4,
                        "Median Nerve",
                        "Which intrinsic hand muscle is innervated by the recurrent branch of the median nerve?",
                        "Abductor pollicis brevis",
                        (
                            "Adductor pollicis",
                            "First dorsal interosseous",
                            "Abductor digiti minimi",
                        ),
                        "The recurrent branch of the median nerve supplies the thenar muscles (APB, OP, superficial FPB).",
                    ),
                ),
            ),
        ),
        written_questions=(
            DemoWrittenSpec(
                "explain",
                "discuss",
                1,
                "Explain why an upper motor neuron lesion of the facial nerve spares the forehead while a lower motor neuron lesion causes complete ipsilateral facial paralysis.",
                "The upper facial motor nucleus receives bilateral corticobulbar input, so a unilateral upper motor neuron lesion spares the forehead. A lower motor neuron lesion interrupts the final common pathway to both upper and lower facial muscles on the ipsilateral side.",
                (
                    (
                        "Bilateral upper-face corticobulbar innervation",
                        50,
                        ("bilateral", "both hemispheres", "upper face"),
                    ),
                    (
                        "Lower motor neuron interrupts final common pathway",
                        50,
                        ("lower motor", "ipsilateral", "upper and lower"),
                    ),
                ),
            ),
            DemoWrittenSpec(
                "enumerate",
                "mention",
                3,
                "List three cranial nerves that pass through the jugular foramen.",
                "Glossopharyngeal nerve (CN IX), vagus nerve (CN X), and accessory nerve (CN XI).",
                (
                    ("CN IX / Glossopharyngeal", 34, ("glossopharyngeal", "ix", "9")),
                    ("CN X / Vagus", 33, ("vagus", "x", "10")),
                    ("CN XI / Accessory", 33, ("accessory", "xi", "11")),
                ),
            ),
            DemoWrittenSpec(
                "complete",
                "complete",
                2,
                "The afferent limb of the corneal blink reflex is mediated by ___ and the efferent limb is mediated by ___.",
                "Ophthalmic division of trigeminal nerve (CN V1) and facial nerve (CN VII).",
                (
                    ("Afferent CN V1", 50, ("v1", "ophthalmic", "trigeminal")),
                    ("Efferent CN VII", 50, ("vii", "facial", "7")),
                ),
            ),
            DemoWrittenSpec(
                "explain",
                "discuss",
                1,
                "Explain why a midshaft humeral fracture produces wrist drop while usually preserving elbow extension.",
                "The radial nerve runs in the spiral groove of the midshaft humerus after giving off its motor branches to the triceps brachii proximally. Therefore, distal wrist extensors are paralyzed while triceps elbow extension is spared.",
                (
                    ("Radial nerve in spiral groove", 50, ("radial", "spiral groove")),
                    ("Triceps branches arise proximally", 50, ("triceps", "proximal", "spared")),
                ),
            ),
            DemoWrittenSpec(
                "enumerate",
                "mention",
                2,
                "Name two muscles innervated by the axillary nerve.",
                "Deltoid and teres minor.",
                (("Deltoid", 50, ("deltoid",)), ("Teres minor", 50, ("teres minor",))),
            ),
            DemoWrittenSpec(
                "explain",
                "discuss",
                1,
                "Explain why sensation over the central palm is typically preserved in carpal tunnel syndrome.",
                "The palmar cutaneous branch of the median nerve branches proximal to the carpal tunnel and passes superficial to the flexor retinaculum, avoiding compression inside the tunnel.",
                (
                    ("Palmar cutaneous branch", 50, ("palmar cutaneous",)),
                    (
                        "Passes superficial to flexor retinaculum",
                        50,
                        ("superficial", "retinaculum", "outside"),
                    ),
                ),
            ),
            DemoWrittenSpec(
                "enumerate",
                "mention",
                2,
                "Name the two spinal roots injured in Erb-Duchenne palsy.",
                "C5 and C6.",
                (("C5", 50, ("c5",)), ("C6", 50, ("c6",))),
            ),
            DemoWrittenSpec(
                "complete",
                "complete",
                1,
                "In a unilateral right vagus nerve (CN X) lesion, the uvula deviates toward the ___ side.",
                "Left (contralateral / unaffected) side.",
                (
                    (
                        "Left / unaffected side",
                        100,
                        ("left", "contralateral", "unaffected", "healthy"),
                    ),
                ),
            ),
            DemoWrittenSpec(
                "explain",
                "discuss",
                1,
                "Explain the anatomical basis of the ulnar paradox in distal versus proximal ulnar nerve lesions.",
                "In a distal ulnar lesion at the wrist, flexor digitorum profundus to the 4th and 5th digits remains intact and flexes the interphalangeal joints unopposed by paralyzed lumbricals, producing a more pronounced claw hand than a proximal lesion.",
                (
                    (
                        "Intact flexor digitorum profundus",
                        50,
                        ("fdp", "flexor digitorum profundus"),
                    ),
                    (
                        "Unopposed IP flexion / paralyzed lumbricals",
                        50,
                        ("lumbrical", "claw", "flexion"),
                    ),
                ),
            ),
            DemoWrittenSpec(
                "enumerate",
                "mention",
                2,
                "Name two signs of Horner syndrome that can accompany a Klumpke (C8–T1) plexus injury.",
                "Ptosis, miosis, and anhidrosis (any two).",
                (
                    ("Ptosis or Miosis", 50, ("ptosis", "miosis")),
                    ("Anhidrosis or second sign", 50, ("anhidrosis", "miosis", "ptosis")),
                ),
            ),
        ),
    ),
    # ------------------------------------------------------------------
    # 2. Medical Physiology
    # ------------------------------------------------------------------
    DemoSubjectSpec(
        slug="demo-physiology",
        material_slug="demo-physiology",
        title="Medical Physiology",
        description="Cardiac cycle mechanics, ECG physiology, hemodynamic regulation, renal GFR control, and acid-base balance.",
        position=2,
        final_exam_title="Medical Physiology — Final Exam",
        written_exam_title="Medical Physiology — Written Assessment",
        sheets=(
            DemoSheetSpec(
                slug="demo-physiology-cardiac-cycle",
                file_name="demo-physiology-cardiac-cycle.pdf",
                title="Cardiac Cycle, ECG & Hemodynamic Regulation",
                summary="Wiggers diagram phases, pressure-volume loops, Frank-Starling law, and autonomic control of cardiac output.",
                position=1,
                pages=(
                    (
                        "Phases of the Cardiac Cycle",
                        (
                            "Each cardiac cycle begins with atrial contraction (a wave on the jugular venous pulse), contributing the final 20% of ventricular filling at rest.",
                            "Isovolumetric contraction begins immediately after mitral and tricuspid valve closure (S1 heart sound); ventricular pressure rises steeply while volume remains constant.",
                            "When left ventricular pressure exceeds aortic pressure (~80 mmHg), the aortic valve opens and rapid ventricular ejection begins.",
                            "Closure of the aortic and pulmonic valves produces S2 and the dicrotic notch on the aortic pressure tracing, initiating isovolumetric relaxation.",
                        ),
                    ),
                    (
                        "Heart Sounds & Ventricular Filling",
                        (
                            "S1 reflects closure of the AV valves (mitral and tricuspid); S2 reflects closure of the semilunar valves (aortic and pulmonic).",
                            "Physiologic splitting of S2 widens during inspiration because increased venous return to the right heart delays pulmonic valve closure (P2).",
                            "S3 occurs during early rapid ventricular filling and is normal in young adults or athletes, but indicates volume overload (e.g., heart failure) in older adults.",
                            "S4 occurs during late diastole (atrial contraction) against a stiff, noncompliant ventricle such as in left ventricular hypertrophy.",
                        ),
                    ),
                    (
                        "Pressure-Volume Loops & Preload/Afterload",
                        (
                            "Stroke volume (SV) equals End-Diastolic Volume (EDV) minus End-Systolic Volume (ESV). Ejection fraction is SV divided by EDV (normal 55–70%).",
                            "Increased preload shifts EDV to the right along the Frank-Starling curve, increasing stroke volume via optimal actin-myosin overlap.",
                            "Increased afterload (aortic pressure) raises the pressure required to open the aortic valve, increasing ESV and decreasing stroke volume.",
                            "Increased contractility (positive inotropy, e.g., beta-1 stimulation) steepens the end-systolic pressure-volume relationship (ESPVR), decreasing ESV and increasing SV.",
                        ),
                    ),
                    (
                        "Cardiac Action Potential & ECG Correlation",
                        (
                            "Ventricular myocyte action potentials have 5 phases: Phase 0 (fast Na+ influx), Phase 1 (transient K+ efflux), Phase 2 (plateau: Ca2+ influx balanced by K+ efflux), Phase 3 (K+ efflux repolarization), and Phase 4 (resting membrane potential).",
                            "SA node pacemaker cells lack a fast Na+ upstroke; their Phase 4 funny current (If, Na+ influx) drives spontaneous depolarization and Phase 0 depends on L-type Ca2+ channels.",
                            "On the ECG, the P wave represents atrial depolarization, the QRS complex represents ventricular depolarization, and the T wave represents ventricular repolarization.",
                            "The PR interval (120–200 ms) reflects AV nodal delay, allowing complete ventricular filling before systole.",
                        ),
                    ),
                    (
                        "Hemodynamics & Baroreceptor Reflex",
                        (
                            "Mean Arterial Pressure (MAP) equals Cardiac Output (CO) multiplied by Total Peripheral Resistance (TPR), where CO = Heart Rate x Stroke Volume.",
                            "By Poiseuille's law, vascular resistance is inversely proportional to the fourth power of vessel radius (R ~ 1 / r^4), making arterioles the primary site of resistance.",
                            "Carotid sinus (CN IX) and aortic arch (CN X) baroreceptors detect arterial stretch and relay to the nucleus tractus solitarius (NTS) in the medulla.",
                            "Acute hemorrhage reduces stretch, decreasing baroreceptor firing and triggering sympathetic activation (tachycardia, arteriolar vasoconstriction, venoconstriction).",
                        ),
                    ),
                    (
                        "High-Yield Hemodynamic Summary",
                        (
                            "Exercise increases venous return, contractility, and heart rate while metabolic vasodilation in skeletal muscle lowers TPR, elevating systolic BP with minimal change in diastolic BP.",
                            "Coronary blood flow to the left ventricle occurs predominantly during diastole because systolic myocardial compression collapses subendocardial vessels.",
                        ),
                    ),
                ),
                questions=(
                    _mcq(
                        "phys-cc-1",
                        "easy",
                        "ai-sheet",
                        1,
                        "Cardiac Cycle",
                        "Which event produces the first heart sound (S1)?",
                        "Closure of the mitral and tricuspid valves",
                        (
                            "Closure of the aortic and pulmonic valves",
                            "Opening of the aortic valve",
                            "Rapid ventricular filling",
                        ),
                        "S1 marks the onset of ventricular systole when the AV valves close.",
                    ),
                    _mcq(
                        "phys-cc-2",
                        "easy",
                        "ai-sheet",
                        3,
                        "Ejection Fraction",
                        "A ventricle has an end-diastolic volume (EDV) of 120 mL and an end-systolic volume (ESV) of 48 mL. What is its ejection fraction?",
                        "60%",
                        ("40%", "72%", "50%"),
                        "SV = 120 - 48 = 72 mL; EF = 72 / 120 = 60%.",
                    ),
                    _tf(
                        "phys-cc-3",
                        "easy",
                        "ai-sheet",
                        4,
                        "ECG Basics",
                        "The PR interval reflects electrical conduction delay through the AV node.",
                        True,
                        "AV nodal delay ensures atrial contraction finishes before ventricular systole begins.",
                    ),
                    _tf(
                        "phys-cc-4",
                        "easy",
                        "exam",
                        6,
                        "Coronary Perfusion",
                        "Left ventricular coronary blood flow peaks during ventricular systole.",
                        False,
                        "Systolic wall tension compresses subendocardial vessels; left ventricular perfusion peaks during diastole.",
                    ),
                    _mcq(
                        "phys-cc-5",
                        "medium",
                        "ai-sheet",
                        2,
                        "Heart Sounds",
                        "Why does physiologic splitting of S2 widen during inspiration?",
                        "Increased venous return to the right heart delays pulmonic valve closure",
                        (
                            "Increased left ventricular stroke volume delays aortic closure",
                            "Increased intrathoracic pressure accelerates pulmonic closure",
                            "Decreased pulmonary vascular capacitance speeds right ventricular emptying",
                        ),
                        "Negative intrathoracic pressure draws more venous blood into the right ventricle, prolonging right ventricular ejection.",
                    ),
                    _mcq(
                        "phys-cc-6",
                        "medium",
                        "ai-sheet",
                        4,
                        "Pacemaker Potential",
                        "Which ion current is primarily responsible for Phase 0 depolarization in SA nodal pacemaker cells?",
                        "Calcium influx through L-type Ca2+ channels",
                        (
                            "Fast sodium influx through voltage-gated Na+ channels",
                            "Potassium efflux through delayed rectifier channels",
                            "Chloride influx",
                        ),
                        "SA node cells lack functional fast Na+ channels and rely on L-type Ca2+ channels for Phase 0.",
                    ),
                    _tf(
                        "phys-cc-7",
                        "medium",
                        "exam",
                        5,
                        "Poiseuille Law",
                        "Halving the radius of an arteriole increases its resistance by a factor of 16.",
                        True,
                        "Resistance varies inversely with the fourth power of radius (2^4 = 16).",
                    ),
                    _mcq(
                        "phys-cc-8",
                        "medium",
                        "exam",
                        3,
                        "PV Loop",
                        "An acute increase in systemic afterload has which immediate effect on the left ventricular pressure-volume loop?",
                        "Increased end-systolic volume and decreased stroke volume",
                        (
                            "Decreased end-systolic volume and increased stroke volume",
                            "Decreased peak systolic pressure",
                            "Increased ejection fraction",
                        ),
                        "Higher aortic pressure forces the aortic valve to close earlier at a higher ESV, reducing stroke volume.",
                    ),
                    _mcq(
                        "phys-cc-9",
                        "hard",
                        "ai-sheet",
                        5,
                        "Baroreceptor Reflex",
                        "Afferent signals from the carotid sinus baroreceptors travel to the nucleus tractus solitarius via which cranial nerve?",
                        "Glossopharyngeal nerve (CN IX)",
                        ("Vagus nerve (CN X)", "Hypoglossal nerve (CN XII)", "Phrenic nerve"),
                        "Carotid sinus signals travel via CN IX (Hering's nerve), while aortic arch signals travel via CN X.",
                    ),
                    _mcq(
                        "phys-cc-10",
                        "hard",
                        "exam",
                        2,
                        "S4 Heart Sound",
                        "An S4 heart sound is most strongly associated with which physiological condition?",
                        "Atrial contraction against a stiff, hypertrophied ventricle",
                        (
                            "Rapid early diastolic filling in a young athlete",
                            "Mitral valve prolapse during mid-systole",
                            "Delayed closure of the pulmonic valve",
                        ),
                        "S4 occurs in late diastole when atrial kick strikes a noncompliant ventricular wall.",
                    ),
                    _tf(
                        "phys-cc-11",
                        "hard",
                        "ai-sheet",
                        4,
                        "Plateau Phase",
                        "During Phase 2 (plateau) of the ventricular action potential, inward Ca2+ current is balanced by outward K+ current.",
                        True,
                        "This balance sustains depolarization and triggers excitation-contraction coupling.",
                    ),
                    _mcq(
                        "phys-cc-12",
                        "hard",
                        "exam",
                        3,
                        "Contractility",
                        "Administration of a beta-1 adrenergic agonist shifts the left ventricular pressure-volume loop in which manner?",
                        "Steepens ESPVR, decreases ESV, and increases stroke volume",
                        (
                            "Flattens ESPVR and increases ESV",
                            "Reduces preload without changing ESV",
                            "Eliminates isovolumetric relaxation",
                        ),
                        "Positive inotropy increases ESPVR slope, enabling more complete systolic emptying.",
                    ),
                ),
            ),
            DemoSheetSpec(
                slug="demo-physiology-renal-acid-base",
                file_name="demo-physiology-renal-acid-base.pdf",
                title="Renal Glomerular Filtration & Acid-Base Balance",
                summary="Starling forces in the glomerulus, nephron segment transport, RAAS regulation, and Winter's formula compensation.",
                position=2,
                pages=(
                    (
                        "Glomerular Filtration & Starling Forces",
                        (
                            "Glomerular Filtration Rate (GFR) is governed by net filtration pressure: NFP = (PGC - PBS) - (piGC - piBS), where capillary oncotic pressure opposes filtration.",
                            "Inulin clearance provides the gold-standard measure of GFR because it is freely filtered and neither reabsorbed nor secreted; creatinine slightly overestimates GFR due to tubular secretion.",
                            "Afferent arteriolar constriction reduces both RBF and GFR; efferent arteriolar constriction reduces RBF while initially preserving or increasing GFR (increasing filtration fraction).",
                            "Autoregulation maintains steady GFR across MAP 80–180 mmHg via the myogenic mechanism and tubuloglomerular feedback at the macula densa.",
                        ),
                    ),
                    (
                        "Proximal Tubule & Loop of Henle",
                        (
                            "The proximal convoluted tubule (PCT) reabsorbs ~65% of filtered Na+ and water, 100% of filtered glucose and amino acids, and ~85% of filtered bicarbonate via carbonic anhydrase.",
                            "PTH acts on the PCT to inhibit Na+/phosphate cotransporters, causing phosphaturia.",
                            "The thin descending limb of the loop of Henle is permeable to water but impermeable to NaCl, concentrating the tubular fluid.",
                            "The thick ascending limb (TAL) actively reabsorbs Na+, K+, and 2Cl- via the NKCC2 transporter while remaining impermeable to water, generating the corticomedullary osmotic gradient.",
                        ),
                    ),
                    (
                        "Distal Nephron, Aldosterone & ADH",
                        (
                            "The early distal convoluted tubule reabsorbs NaCl via the NCC cotransporter (target of thiazide diuretics) and reabsorbs Ca2+ under PTH stimulation.",
                            "Principal cells in the collecting duct respond to aldosterone by upregulating apical ENaC channels and basolateral Na+/K+-ATPase, promoting Na+ reabsorption and K+ secretion.",
                            "Alpha-intercalated cells secrete H+ via H+-ATPase and reabsorb HCO3-.",
                            "ADH (vasopressin) binds V2 receptors on collecting duct principal cells, inserting aquaporin-2 water channels into the apical membrane to concentrate urine.",
                        ),
                    ),
                    (
                        "Acid-Base Physiology & Anion Gap",
                        (
                            "Normal arterial blood gas values: pH 7.35–7.45, PaCO2 35–45 mmHg, HCO3- 22–26 mEq/L.",
                            "The Henderson-Hasselbalch relationship links pH to the ratio of renal HCO3- to respiratory PaCO2.",
                            "Serum anion gap = Na+ - (Cl- + HCO3-), normally 8–12 mEq/L. Elevated anion gap metabolic acidosis (MUDPILES) reflects accumulation of unmeasured organic acids such as ketoacids or lactate.",
                            "Normal anion gap (hyperchloremic) metabolic acidosis arises from GI bicarbonate loss (diarrhea) or renal tubular acidosis.",
                        ),
                    ),
                    (
                        "Compensatory Mechanisms & Winter's Formula",
                        (
                            "Respiratory compensation for metabolic disorders begins within minutes, whereas renal compensation for respiratory disorders takes 3–5 days to reach full effect.",
                            "In metabolic acidosis, expected respiratory compensation is estimated by Winter's formula: expected PaCO2 = (1.5 x HCO3-) + 8 +/- 2 mmHg.",
                            "If measured PaCO2 is higher than expected by Winter's formula, a concomitant respiratory acidosis is present; if lower, a concomitant respiratory alkalosis exists.",
                        ),
                    ),
                    (
                        "Integrated Clinical Review",
                        (
                            "ACE inhibitors dilate the efferent arteriole, reducing intraglomerular pressure and slowing diabetic nephropathy progression, though GFR may dip modestly upon initiation.",
                            "Loop diuretics inhibit NKCC2 in the thick ascending limb, abolishing the lumen-positive potential and increasing urinary excretion of Ca2+ and Mg2+.",
                        ),
                    ),
                ),
                questions=(
                    _mcq(
                        "phys-ren-1",
                        "easy",
                        "ai-sheet",
                        2,
                        "Proximal Tubule",
                        "Which nephron segment normally reabsorbs 100% of filtered glucose?",
                        "Proximal convoluted tubule",
                        (
                            "Thick ascending limb of Henle",
                            "Distal convoluted tubule",
                            "Collecting duct",
                        ),
                        "SGLT2 and SGLT1 transporters in the PCT reabsorb all filtered glucose under normoglycemic conditions.",
                    ),
                    _mcq(
                        "phys-ren-2",
                        "easy",
                        "ai-sheet",
                        3,
                        "ADH Action",
                        "ADH increases water reabsorption in the collecting duct by inserting which channels into the apical membrane of principal cells?",
                        "Aquaporin-2",
                        ("ENaC", "NKCC2", "NCC"),
                        "V2 receptor activation via cAMP/PKA drives translocation of aquaporin-2 vesicles to the apical membrane.",
                    ),
                    _tf(
                        "phys-ren-3",
                        "easy",
                        "ai-sheet",
                        2,
                        "Loop of Henle",
                        "The thick ascending limb of the loop of Henle is impermeable to water.",
                        True,
                        "Active NaCl reabsorption without water makes the TAL the diluting segment.",
                    ),
                    _tf(
                        "phys-ren-4",
                        "easy",
                        "exam",
                        4,
                        "Acid-Base",
                        "Diarrhea typically produces a normal anion gap (hyperchloremic) metabolic acidosis.",
                        True,
                        "Loss of bicarbonate-rich intestinal fluid is compensated by chloride retention.",
                    ),
                    _mcq(
                        "phys-ren-5",
                        "medium",
                        "ai-sheet",
                        1,
                        "Glomerular Hemodynamics",
                        "Selective constriction of the efferent arteriole produces which pattern of renal changes?",
                        "Decreased renal blood flow with increased filtration fraction",
                        (
                            "Increased renal blood flow with decreased GFR",
                            "Decreased GFR and decreased filtration fraction",
                            "No change in intraglomerular pressure",
                        ),
                        "Efferent constriction raises PGC while reducing RBF, raising FF = GFR / RPF.",
                    ),
                    _mcq(
                        "phys-ren-6",
                        "medium",
                        "ai-sheet",
                        3,
                        "Aldosterone",
                        "Aldosterone acts on collecting duct principal cells primarily to cause which effect?",
                        "Sodium reabsorption and potassium secretion",
                        (
                            "Sodium excretion and potassium retention",
                            "Glucose reabsorption",
                            "Phosphate excretion",
                        ),
                        "Aldosterone upregulates ENaC and Na+/K+-ATPase, creating a lumen-negative charge that drives K+ secretion.",
                    ),
                    _tf(
                        "phys-ren-7",
                        "medium",
                        "exam",
                        1,
                        "GFR Measurement",
                        "Creatinine clearance slightly overestimates true GFR because a small fraction of creatinine is secreted by the proximal tubule.",
                        True,
                        "Inulin is neither reabsorbed nor secreted, whereas creatinine undergoes minor tubular secretion.",
                    ),
                    _mcq(
                        "phys-ren-8",
                        "medium",
                        "exam",
                        4,
                        "Anion Gap",
                        "A patient has Na+ 140 mEq/L, Cl- 100 mEq/L, and HCO3- 16 mEq/L. What is the serum anion gap?",
                        "24 mEq/L (elevated)",
                        ("12 mEq/L (normal)", "16 mEq/L (borderline)", "8 mEq/L (normal)"),
                        "Anion gap = 140 - (100 + 16) = 24 mEq/L, indicating high anion gap metabolic acidosis.",
                    ),
                    _mcq(
                        "phys-ren-9",
                        "hard",
                        "ai-sheet",
                        5,
                        "Winter's Formula",
                        "A patient with diabetic ketoacidosis has HCO3- of 12 mEq/L and PaCO2 of 26 mmHg. According to Winter's formula, how should the PaCO2 be interpreted?",
                        "Appropriate respiratory compensation",
                        (
                            "Concomitant respiratory acidosis",
                            "Concomitant respiratory alkalosis",
                            "Primary respiratory alkalosis",
                        ),
                        "Expected PaCO2 = (1.5 x 12) + 8 +/- 2 = 24–28 mmHg; 26 mmHg confirms pure compensation.",
                    ),
                    _mcq(
                        "phys-ren-10",
                        "hard",
                        "exam",
                        6,
                        "Loop Diuretics",
                        "Why do loop diuretics increase urinary calcium excretion?",
                        "Inhibition of NKCC2 abolishes the lumen-positive electrical potential needed for paracellular Ca2+ reabsorption",
                        (
                            "They directly block PTH receptors in the PCT",
                            "They upregulate calcitonin secretion",
                            "They inhibit SGLT2 in the proximal tubule",
                        ),
                        "Blocking NKCC2 eliminates K+ back-diffusion and the lumen-positive charge that drives paracellular Ca2+ and Mg2+ uptake.",
                    ),
                    _tf(
                        "phys-ren-11",
                        "hard",
                        "ai-sheet",
                        5,
                        "Compensation Timing",
                        "Full renal bicarbonate compensation for chronic respiratory acidosis occurs within 10 to 15 minutes.",
                        False,
                        "Renal compensation requires 3 to 5 days to reach steady state.",
                    ),
                    _mcq(
                        "phys-ren-12",
                        "hard",
                        "exam",
                        2,
                        "PTH Action",
                        "In the proximal convoluted tubule, parathyroid hormone (PTH) directly inhibits which transport process?",
                        "Sodium-phosphate cotransport",
                        (
                            "Sodium-glucose cotransport",
                            "NKCC2 cotransport",
                            "Aquaporin-2 insertion",
                        ),
                        "PTH decreases apical Na+/Pi cotransporters in the PCT, increasing urinary phosphate excretion.",
                    ),
                ),
            ),
        ),
        written_questions=(
            DemoWrittenSpec(
                "explain",
                "discuss",
                1,
                "Explain how selective efferent arteriolar constriction alters renal blood flow, glomerular capillary hydrostatic pressure, and filtration fraction.",
                "Efferent arteriolar constriction increases vascular resistance, decreasing renal blood flow, while damming blood in the glomerulus raises glomerular capillary hydrostatic pressure (PGC). Consequently, GFR is maintained or rises slightly, increasing the filtration fraction.",
                (
                    (
                        "Decreased renal blood flow",
                        34,
                        ("decreased", "reduces", "rbf", "renal blood flow"),
                    ),
                    (
                        "Increased glomerular hydrostatic pressure",
                        33,
                        ("hydrostatic", "pgc", "pressure"),
                    ),
                    ("Increased filtration fraction", 33, ("filtration fraction", "ff")),
                ),
            ),
            DemoWrittenSpec(
                "enumerate",
                "mention",
                3,
                "List three substances completely or predominantly reabsorbed in the proximal convoluted tubule.",
                "Glucose, amino acids, and sodium/water/bicarbonate (any three).",
                (
                    ("Glucose", 34, ("glucose",)),
                    ("Amino acids", 33, ("amino acid",)),
                    (
                        "Sodium, water, or bicarbonate",
                        33,
                        ("sodium", "water", "bicarbonate", "na+", "hco3"),
                    ),
                ),
            ),
            DemoWrittenSpec(
                "complete",
                "complete",
                1,
                "In metabolic acidosis, Winter's formula estimates expected PaCO2 as (1.5 x HCO3-) + ___ +/- 2 mmHg.",
                "8",
                (("Constant 8", 100, ("8", "eight")),),
            ),
            DemoWrittenSpec(
                "explain",
                "discuss",
                1,
                "Explain why physiologic splitting of S2 widens during inspiration.",
                "Inspiration lowers intrathoracic pressure, increasing venous return to the right atrium and ventricle. The larger right ventricular stroke volume prolongs right ventricular ejection and delays pulmonic valve closure (P2).",
                (
                    (
                        "Increased venous return to right heart",
                        50,
                        ("venous return", "right ventricle", "intrathoracic"),
                    ),
                    ("Delayed pulmonic valve closure", 50, ("pulmonic", "p2", "delay")),
                ),
            ),
            DemoWrittenSpec(
                "enumerate",
                "mention",
                2,
                "Name the two cranial nerves carrying afferent signals from the carotid sinus and aortic arch baroreceptors.",
                "Glossopharyngeal nerve (CN IX) and vagus nerve (CN X).",
                (
                    ("CN IX / Glossopharyngeal", 50, ("glossopharyngeal", "ix", "9")),
                    ("CN X / Vagus", 50, ("vagus", "x", "10")),
                ),
            ),
            DemoWrittenSpec(
                "explain",
                "discuss",
                1,
                "Explain how ADH (vasopressin) concentrates urine in the collecting duct.",
                "ADH binds V2 receptors on principal cells, activating cAMP/PKA signaling to insert aquaporin-2 water channels into the apical membrane, allowing water to move down the medullary osmotic gradient.",
                (
                    ("V2 receptor / cAMP signaling", 50, ("v2", "camp", "principal")),
                    (
                        "Aquaporin-2 insertion and water reabsorption",
                        50,
                        ("aquaporin", "aqp2", "water"),
                    ),
                ),
            ),
            DemoWrittenSpec(
                "complete",
                "complete",
                1,
                "The plateau (Phase 2) of the ventricular myocyte action potential is maintained by inward ___ current balancing outward potassium current.",
                "Calcium (Ca2+)",
                (("Calcium influx", 100, ("calcium", "ca2+", "ca")),),
            ),
            DemoWrittenSpec(
                "explain",
                "discuss",
                1,
                "Explain why left ventricular coronary blood flow occurs predominantly during diastole.",
                "During systole, forceful contraction of the thick left ventricular myocardium compresses intramyocardial coronary vessels and raises extravascular resistance. During diastole, myocardial relaxation permits high coronary perfusion.",
                (
                    ("Systolic compression of vessels", 50, ("compression", "systole", "contract")),
                    (
                        "Diastolic relaxation permits perfusion",
                        50,
                        ("diastole", "relaxation", "perfusion"),
                    ),
                ),
            ),
            DemoWrittenSpec(
                "enumerate",
                "mention",
                2,
                "Name two physiological effects of aldosterone on collecting duct principal cells.",
                "Increases sodium reabsorption and increases potassium secretion.",
                (
                    ("Sodium reabsorption", 50, ("sodium", "na+", "enac")),
                    ("Potassium secretion", 50, ("potassium", "k+", "secretion")),
                ),
            ),
            DemoWrittenSpec(
                "complete",
                "complete",
                1,
                "Serum anion gap is calculated as Na+ minus the sum of Cl- and ___.",
                "HCO3- (bicarbonate)",
                (("Bicarbonate / HCO3-", 100, ("hco3", "bicarbonate")),),
            ),
        ),
    ),
    # ------------------------------------------------------------------
    # 3. Dental Histology & Oral Biology
    # ------------------------------------------------------------------
    DemoSubjectSpec(
        slug="demo-dental-histology",
        material_slug="demo-dental-histology",
        title="Dental Histology & Oral Biology",
        description="Enamel amelogenesis, enamel microstructure, dentin-pulp complex, and periodontal ligament biology.",
        position=3,
        final_exam_title="Dental Histology & Oral Biology — Final Exam",
        written_exam_title="Dental Histology & Oral Biology — Written Assessment",
        sheets=(
            DemoSheetSpec(
                slug="demo-dental-enamel-amelogenesis",
                file_name="demo-dental-enamel-amelogenesis.pdf",
                title="Enamel Amelogenesis & Structural Features",
                summary="Life cycle of ameloblasts, Tomes' process, incremental lines of Retzius, Hunter-Schreger bands, and clinical enamel defects.",
                position=1,
                pages=(
                    (
                        "Composition & Physical Properties of Enamel",
                        (
                            "Enamel is the hardest mineralized tissue in the human body, composed of approximately 96% inorganic hydroxyapatite crystals by weight and 4% organic matrix and water.",
                            "Unlike dentin, cementum, and bone, enamel is ectodermal in origin, derived from ameloblasts of the inner enamel epithelium.",
                            "Mature enamel is completely acellular and avascular, meaning it cannot remodel or biologically regenerate once ameloblasts are lost upon tooth eruption.",
                            "Fluoride substitutes for hydroxyl ions in hydroxyapatite to form fluorapatite, lowering critical pH for demineralization from ~5.5 to ~4.5.",
                        ),
                    ),
                    (
                        "Stages of Amelogenesis",
                        (
                            "Amelogenesis proceeds through six morphologic stages: morphogenetic, organizing, formative (secretory), maturative, protective, and desmolytic.",
                            "During the secretory stage, ameloblasts develop a conical apical extension called Tomes' process, which organizes hydroxyapatite crystals into keyhole-shaped enamel rods (prisms) and interrod enamel.",
                            "Amelogenin accounts for roughly 90% of the early organic enamel matrix and regulates crystal growth before being degraded during maturation.",
                            "During maturation, ameloblasts alternate between ruffle-ended and smooth-ended borders to pump calcium/phosphate in and remove water and matrix proteins.",
                        ),
                    ),
                    (
                        "Incremental Lines & Optical Phenomena",
                        (
                            "Cross-striations represent daily (~4 micrometer) rhythmic increments of enamel matrix deposition.",
                            "Striae of Retzius are weekly (7–10 day) incremental growth lines that terminate at the enamel surface as shallow grooves called perikymata.",
                            "The neonatal line is an accentuated stria of Retzius separating prenatal from postnatal enamel in primary teeth and permanent first molars.",
                            "Hunter-Schreger bands are alternating light and dark optical bands seen under reflected light due to sinusoidal decussation of adjacent groups of enamel rods, providing fracture resistance.",
                        ),
                    ),
                    (
                        "Dentinoenamel Junction & Special Structures",
                        (
                            "The dentinoenamel junction (DEJ) is scalloped in cross-section with concavities facing enamel, increasing surface area and mechanical interlocking to resist shear.",
                            "Enamel spindles are odontoblast processes that crossed the DEJ into enamel before mineralization; they are most numerous beneath cusp tips.",
                            "Enamel tufts are hypomineralized, grass-like ribbon structures projecting from the DEJ into the inner third of enamel.",
                            "Enamel lamellae are thin, leaf-like hypomineralized faults extending from the outer enamel surface toward the DEJ.",
                        ),
                    ),
                    (
                        "Protective & Desmolytic Stages",
                        (
                            "After maturation, ameloblasts shorten and unite with the outer enamel epithelium to form the reduced enamel epithelium (REE), which protects enamel from connective tissue resorption.",
                            "As the tooth erupts, the REE fuses with oral epithelium to form the initial junctional epithelium.",
                            "Premature loss of REE allows dental follicle cells to contact enamel and deposit coronal cementum or cause resorption.",
                        ),
                    ),
                    (
                        "Clinical Correlations",
                        (
                            "Amelogenesis imperfecta represents inherited defects in enamel formation (hypoplastic, hypomaturation, or hypocalcified types) affecting both primary and permanent dentitions.",
                            "Dental fluorosis results from excessive systemic fluoride intake during amelogenesis, causing hypomineralized subsurface mottling.",
                        ),
                    ),
                ),
                questions=(
                    _mcq(
                        "dent-en-1",
                        "easy",
                        "ai-sheet",
                        1,
                        "Enamel Composition",
                        "Approximately what percentage of mature enamel by weight is inorganic hydroxyapatite?",
                        "96%",
                        ("70%", "50%", "82%"),
                        "Mature enamel is ~96% inorganic mineral by weight, making it the hardest tissue in the body.",
                    ),
                    _mcq(
                        "dent-en-2",
                        "easy",
                        "ai-sheet",
                        2,
                        "Amelogenesis",
                        "Which apical cytoplasmic extension of secretory ameloblasts is responsible for forming enamel rods (prisms)?",
                        "Tomes' process",
                        (
                            "Odontoblast process",
                            "Hertwig's root sheath",
                            "Reduced enamel epithelium",
                        ),
                        "Tomes' process dictates the orientation of rod and interrod hydroxyapatite crystals.",
                    ),
                    _tf(
                        "dent-en-3",
                        "easy",
                        "ai-sheet",
                        1,
                        "Embryologic Origin",
                        "Enamel is derived from ectoderm, whereas dentin and pulp are derived from ectomesenchyme.",
                        True,
                        "Ameloblasts differentiate from the ectodermal inner enamel epithelium.",
                    ),
                    _tf(
                        "dent-en-4",
                        "easy",
                        "exam",
                        3,
                        "Neonatal Line",
                        "The neonatal line is an accentuated incremental line of Retzius marking the physiological stress of birth.",
                        True,
                        "It separates prenatal from postnatal enamel in deciduous teeth and first permanent molars.",
                    ),
                    _mcq(
                        "dent-en-5",
                        "medium",
                        "ai-sheet",
                        3,
                        "Surface Microstructure",
                        "Where striae of Retzius reach the outer enamel surface, they form shallow horizontal grooves known as:",
                        "Perikymata",
                        ("Enamel spindles", "Hunter-Schreger bands", "Gnarled enamel"),
                        "Perikymata are the external surface manifestations of striae of Retzius.",
                    ),
                    _mcq(
                        "dent-en-6",
                        "medium",
                        "ai-sheet",
                        4,
                        "DEJ Structures",
                        "Which enamel structure represents trapped odontoblast processes extending across the dentinoenamel junction into inner enamel?",
                        "Enamel spindles",
                        ("Enamel lamellae", "Enamel tufts", "Perikymata"),
                        "Enamel spindles are short extensions of odontoblast processes trapped during early amelogenesis.",
                    ),
                    _tf(
                        "dent-en-7",
                        "medium",
                        "exam",
                        1,
                        "Fluorapatite",
                        "Substitution of fluoride into hydroxyapatite lowers the critical pH for enamel demineralization from about 5.5 to 4.5.",
                        True,
                        "Fluorapatite is less soluble in bacterial acids than hydroxyapatite.",
                    ),
                    _mcq(
                        "dent-en-8",
                        "medium",
                        "exam",
                        2,
                        "Matrix Proteins",
                        "Which protein constitutes approximately 90% of the organic matrix secreted during early amelogenesis?",
                        "Amelogenin",
                        ("Type I collagen", "Dentin sialoprotein", "Elastin"),
                        "Amelogenin dominates the secretory enamel matrix and is removed during maturation.",
                    ),
                    _mcq(
                        "dent-en-9",
                        "hard",
                        "ai-sheet",
                        3,
                        "Optical Phenomenon",
                        "Hunter-Schreger bands observed in longitudinal ground sections of enamel are caused by:",
                        "Alternating changes in the direction (decussation) of groups of enamel rods",
                        (
                            "Daily circadian variation in mineralization",
                            "Cracks extending from the outer enamel surface",
                            "Retained amelogenin globules at the DEJ",
                        ),
                        "Sinusoidal bending of adjacent rod groups reflects light differently, creating alternating diazones and parazones.",
                    ),
                    _mcq(
                        "dent-en-10",
                        "hard",
                        "exam",
                        5,
                        "Reduced Enamel Epithelium",
                        "Upon tooth eruption into the oral cavity, fusion of the reduced enamel epithelium with the oral epithelium establishes which structure?",
                        "Initial junctional epithelium",
                        ("Periodontal ligament", "Cellular cementum", "Mantle dentin"),
                        "The REE merges with oral epithelium to create the epithelial attachment (junctional epithelium).",
                    ),
                    _tf(
                        "dent-en-11",
                        "hard",
                        "ai-sheet",
                        4,
                        "Enamel Lamellae",
                        "Enamel tufts extend inward from the outer enamel surface, whereas enamel lamellae originate at the DEJ.",
                        False,
                        "It is the reverse: tufts originate at the DEJ, whereas lamellae extend from the outer surface inward.",
                    ),
                    _mcq(
                        "dent-en-12",
                        "hard",
                        "exam",
                        2,
                        "Maturation Stage",
                        "During the maturation stage of amelogenesis, ameloblasts cycle between which two apical morphologies to remove matrix and add mineral?",
                        "Ruffle-ended and smooth-ended ameloblasts",
                        (
                            "Columnar and squamous odontoblasts",
                            "Tomes-bearing and desmolytic ameloblasts",
                            "Stellate and cuboidal ameloblasts",
                        ),
                        "Ruffle-ended ameloblasts pump calcium and remove proteins; smooth-ended allow ion equilibration.",
                    ),
                ),
            ),
            DemoSheetSpec(
                slug="demo-dental-dentin-pulp-pdl",
                file_name="demo-dental-dentin-pulp-pdl.pdf",
                title="Dentin-Pulp Complex & Periodontal Ligament",
                summary="Primary, secondary, and tertiary dentin, hydrodynamic theory of sensitivity, pulp zones, and PDL principal fiber groups.",
                position=2,
                pages=(
                    (
                        "Dentin Composition & Types",
                        (
                            "Dentin is ~70% inorganic hydroxyapatite, 20% organic matrix (predominantly Type I collagen), and 10% water, giving it elastic resilience that supports brittle overlying enamel.",
                            "Primary dentin forms prior to root completion; mantle dentin is the outermost 15–20 micrometer layer beneath enamel, while circumpulpal dentin forms the bulk.",
                            "Secondary dentin forms slowly throughout life after root completion, gradually narrowing the pulp chamber.",
                            "Tertiary (reparative or reactionary) dentin is deposited locally in response to caries, attrition, or operative trauma.",
                        ),
                    ),
                    (
                        "Dentinal Tubules & Hydrodynamic Theory",
                        (
                            "Dentinal tubules follow an S-shaped primary curvature from the pulp to the DEJ and are wider and more densely packed near the pulp than near the DEJ.",
                            "Peritubular dentin is more heavily mineralized than intertubular dentin.",
                            "The hydrodynamic theory (Brannstrom) explains dentin hypersensitivity: thermal, osmotic, or tactile stimuli cause rapid fluid movement inside open dentinal tubules, mechanically deforming A-delta nerve endings in the odontoblast layer.",
                        ),
                    ),
                    (
                        "Histologic Zones of the Dental Pulp",
                        (
                            "From periphery to center, the dental pulp displays four zones: (1) Odontoblastic layer, (2) Cell-free zone of Weil, (3) Cell-rich zone, and (4) Pulp core.",
                            "The subodontoblastic nerve plexus of Raschkow resides near the cell-free and cell-rich zones, branching into myelinated A-delta fibers (sharp, localized pain) and unmyelinated C fibers (dull, throbbing pain).",
                            "Because pulp is enclosed within rigid dentin walls, inflammatory edema rapidly elevates intrapulpal pressure, risking ischemia and necrosis.",
                        ),
                    ),
                    (
                        "Periodontal Ligament (PDL) Principal Fibers",
                        (
                            "The periodontal ligament is a specialized dense connective tissue (0.15–0.38 mm wide) anchoring cementum to alveolar bone via embedded Sharpey's fibers.",
                            "Principal fiber groups include alveolar crest, horizontal, oblique, apical, and interradicular fibers.",
                            "Oblique fibers are the largest and most numerous group, converting vertical occlusal forces into tension on the alveolar bone.",
                            "Oxytalan fibers run parallel to the root surface and support PDL blood vessels.",
                        ),
                    ),
                    (
                        "PDL Cells, Innervation & Remodeling",
                        (
                            "Fibroblasts are the most abundant PDL cells and exhibit remarkably high collagen turnover, enabling orthodontic tooth movement.",
                            "Epithelial cell rests of Malassez are remnants of Hertwig's epithelial root sheath within the PDL; inflammatory stimulation can cause them to proliferate into periapical cysts.",
                            "PDL mechanoreceptors (Ruffini-like endings) provide precise proprioception to regulate biting force and protect teeth from overload.",
                        ),
                    ),
                    (
                        "Endodontic & Periodontal Clinical Pearls",
                        (
                            "Sharp, brief pain to cold indicates A-delta fiber stimulation in reversible pulpitis; lingering, spontaneous dull pain reflects C-fiber activation in irreversible pulpitis.",
                            "Loss of alveolar crest and oblique fibers in periodontitis leads to pocket formation, mobility, and bone resorption.",
                        ),
                    ),
                ),
                questions=(
                    _mcq(
                        "dent-dp-1",
                        "easy",
                        "ai-sheet",
                        1,
                        "Dentin Matrix",
                        "Which collagen type makes up the majority of the organic matrix of dentin?",
                        "Type I collagen",
                        ("Type II collagen", "Type IV collagen", "Type X collagen"),
                        "Type I collagen accounts for ~90% of dentin's organic matrix.",
                    ),
                    _mcq(
                        "dent-dp-2",
                        "easy",
                        "ai-sheet",
                        4,
                        "PDL Fibers",
                        "Which principal fiber group of the periodontal ligament is the most numerous and bears the majority of vertical masticatory load?",
                        "Oblique fibers",
                        ("Alveolar crest fibers", "Horizontal fibers", "Apical fibers"),
                        "Oblique fibers transfer vertical occlusal forces into tension on alveolar bone.",
                    ),
                    _tf(
                        "dent-dp-3",
                        "easy",
                        "ai-sheet",
                        2,
                        "Dentinal Tubules",
                        "Dentinal tubules are wider and more closely packed near the pulp than near the dentinoenamel junction.",
                        True,
                        "Tubule density and diameter decrease as tubules diverge toward the DEJ.",
                    ),
                    _tf(
                        "dent-dp-4",
                        "easy",
                        "exam",
                        1,
                        "Tertiary Dentin",
                        "Tertiary dentin is deposited locally in response to caries, attrition, or restorative trauma.",
                        True,
                        "Reactionary or reparative tertiary dentin walls off the pulp from focal injury.",
                    ),
                    _mcq(
                        "dent-dp-5",
                        "medium",
                        "ai-sheet",
                        2,
                        "Dentin Sensitivity",
                        "According to Brannstrom's hydrodynamic theory, dentin hypersensitivity is caused by:",
                        "Rapid movement of fluid within dentinal tubules stimulating pulpal A-delta nerve endings",
                        (
                            "Direct depolarization of mineralized hydroxyapatite crystals",
                            "Contraction of enamel spindles",
                            "Release of histamine from ameloblasts",
                        ),
                        "Fluid shifts in exposed tubules mechanically activate intradental mechanoreceptive A-delta fibers.",
                    ),
                    _mcq(
                        "dent-dp-6",
                        "medium",
                        "ai-sheet",
                        3,
                        "Pulp Zones",
                        "Which zone of the dental pulp lies immediately beneath the odontoblastic layer and contains the capillary network and nerve plexus?",
                        "Cell-free zone of Weil",
                        ("Pulp core", "Predentin", "Zone of Malassez"),
                        "The cell-free zone of Weil sits directly subjacent to the odontoblasts.",
                    ),
                    _tf(
                        "dent-dp-7",
                        "medium",
                        "exam",
                        5,
                        "Rests of Malassez",
                        "Epithelial cell rests of Malassez in the periodontal ligament are remnants of Hertwig's epithelial root sheath.",
                        True,
                        "Inflammation can stimulate these epithelial rests to form radicular (periapical) cysts.",
                    ),
                    _mcq(
                        "dent-dp-8",
                        "medium",
                        "exam",
                        6,
                        "Pulpal Pain",
                        "Sharp, brief, well-localized pain triggered by cold stimulation of dentin is mediated primarily by which nerve fibers?",
                        "Myelinated A-delta fibers",
                        (
                            "Unmyelinated C fibers",
                            "Autonomic postganglionic sympathetic fibers",
                            "Motor efferent fibers",
                        ),
                        "A-delta fibers mediate fast, sharp pain; C fibers mediate dull, lingering pain.",
                    ),
                    _mcq(
                        "dent-dp-9",
                        "hard",
                        "ai-sheet",
                        1,
                        "Mantle Dentin",
                        "Which layer of primary dentin is formed first immediately beneath the DEJ and contains larger von Korff collagen fibers?",
                        "Mantle dentin",
                        ("Circumpulpal dentin", "Reparative dentin", "Sclerotic dentin"),
                        "Mantle dentin is the outermost 15–20 micrometer layer deposited initially against the DEJ.",
                    ),
                    _mcq(
                        "dent-dp-10",
                        "hard",
                        "exam",
                        4,
                        "Sharpey's Fibers",
                        "The terminal ends of principal PDL collagen bundles embedded into cementum and alveolar bone are called:",
                        "Sharpey's fibers",
                        ("Oxytalan fibers", "Tomes' fibers", "Reticular fibers"),
                        "Sharpey's fibers anchor the PDL into mineralized cementum and bundle bone.",
                    ),
                    _tf(
                        "dent-dp-11",
                        "hard",
                        "ai-sheet",
                        2,
                        "Peritubular Dentin",
                        "Intertubular dentin is more heavily mineralized than peritubular dentin.",
                        False,
                        "Peritubular dentin has higher mineral content and less collagen than intertubular dentin.",
                    ),
                    _mcq(
                        "dent-dp-12",
                        "hard",
                        "exam",
                        3,
                        "Nerve Plexus",
                        "The subodontoblastic sensory nerve plexus in the coronal dental pulp is named the:",
                        "Plexus of Raschkow",
                        ("Plexus of Auerbach", "Plexus of Meissner", "Plexus of Batson"),
                        "The plexus of Raschkow gives rise to free nerve endings entering the odontoblast layer and inner tubules.",
                    ),
                ),
            ),
        ),
        written_questions=(
            DemoWrittenSpec(
                "explain",
                "discuss",
                1,
                "Explain Brannstrom's hydrodynamic theory of dentin hypersensitivity.",
                "Thermal, osmotic, or tactile stimuli applied to exposed dentin cause rapid outward or inward fluid movement within open dentinal tubules. This fluid shift mechanically deforms A-delta nerve endings in the odontoblast layer, triggering sharp, brief pain.",
                (
                    ("Fluid movement in dentinal tubules", 50, ("fluid", "tubule", "movement")),
                    (
                        "Stimulation of pulpal A-delta nerve fibers",
                        50,
                        ("a-delta", "nerve", "mechanoreceptor", "pain"),
                    ),
                ),
            ),
            DemoWrittenSpec(
                "enumerate",
                "mention",
                4,
                "List the four histologic zones of the dental pulp from periphery to center.",
                "Odontoblastic layer, cell-free zone of Weil, cell-rich zone, and pulp core.",
                (
                    ("Odontoblastic layer", 25, ("odontoblast",)),
                    ("Cell-free zone of Weil", 25, ("cell-free", "weil")),
                    ("Cell-rich zone", 25, ("cell-rich",)),
                    ("Pulp core", 25, ("pulp core", "central")),
                ),
            ),
            DemoWrittenSpec(
                "complete",
                "complete",
                1,
                "The surface grooves formed where striae of Retzius terminate on outer enamel are called ___.",
                "Perikymata",
                (("Perikymata", 100, ("perikymata",)),),
            ),
            DemoWrittenSpec(
                "explain",
                "discuss",
                1,
                "Explain why mature enamel cannot biologically regenerate after tooth eruption.",
                "Enamel is formed by ameloblasts, which fuse into the reduced enamel epithelium and are lost upon tooth eruption. Mature enamel is therefore acellular and avascular and cannot form new enamel.",
                (
                    ("Loss of ameloblasts upon eruption", 50, ("ameloblast", "eruption", "lost")),
                    ("Acellular and avascular tissue", 50, ("acellular", "avascular", "no cells")),
                ),
            ),
            DemoWrittenSpec(
                "enumerate",
                "mention",
                3,
                "Name three principal fiber groups of the periodontal ligament.",
                "Alveolar crest, horizontal, oblique, apical, or interradicular fibers (any three).",
                (
                    (
                        "First PDL group",
                        34,
                        ("oblique", "horizontal", "alveolar crest", "apical", "interradicular"),
                    ),
                    (
                        "Second PDL group",
                        33,
                        ("oblique", "horizontal", "alveolar crest", "apical", "interradicular"),
                    ),
                    (
                        "Third PDL group",
                        33,
                        ("oblique", "horizontal", "alveolar crest", "apical", "interradicular"),
                    ),
                ),
            ),
            DemoWrittenSpec(
                "explain",
                "discuss",
                1,
                "Differentiate enamel tufts from enamel lamellae based on their origin and extent.",
                "Enamel tufts are short, hypomineralized structures originating at the DEJ and projecting into the inner third of enamel. Enamel lamellae are thin, leaf-like faults extending inward from the outer enamel surface toward the DEJ.",
                (
                    ("Tufts originate at DEJ", 50, ("tuft", "dej")),
                    ("Lamellae extend from outer surface", 50, ("lamella", "surface", "outer")),
                ),
            ),
            DemoWrittenSpec(
                "complete",
                "complete",
                1,
                "Epithelial cell rests of Malassez in the periodontal ligament are remnants of ___.",
                "Hertwig's epithelial root sheath (HERS)",
                (("Hertwig's epithelial root sheath", 100, ("hertwig", "hers", "root sheath")),),
            ),
            DemoWrittenSpec(
                "explain",
                "discuss",
                1,
                "Explain the role of Tomes' process during the secretory stage of amelogenesis.",
                "Tomes' process is a conical apical extension of secretory ameloblasts that directs the secretion and orientation of hydroxyapatite crystals into enamel rods (prisms) and interrod enamel.",
                (
                    (
                        "Apical extension of secretory ameloblast",
                        50,
                        ("ameloblast", "apical", "secretory"),
                    ),
                    ("Organizes enamel rods and interrod enamel", 50, ("rod", "prism", "interrod")),
                ),
            ),
            DemoWrittenSpec(
                "enumerate",
                "mention",
                2,
                "Name the two main sensory nerve fiber types in the dental pulp and the pain quality each mediates.",
                "A-delta fibers (sharp, brief pain) and C fibers (dull, throbbing, lingering pain).",
                (
                    ("A-delta sharp pain", 50, ("a-delta", "sharp")),
                    ("C-fiber dull pain", 50, ("c fiber", "c-fiber", "dull", "throbbing")),
                ),
            ),
            DemoWrittenSpec(
                "complete",
                "complete",
                1,
                "The terminal ends of periodontal ligament fibers embedded into cementum and alveolar bone are called ___.",
                "Sharpey's fibers",
                (("Sharpey's fibers", 100, ("sharpey",)),),
            ),
        ),
    ),
    # ------------------------------------------------------------------
    # 4. Clinical Pharmacology
    # ------------------------------------------------------------------
    DemoSubjectSpec(
        slug="demo-pharmacology",
        material_slug="demo-pharmacology",
        title="Clinical Pharmacology",
        description="Autonomic receptor pharmacology, cholinergics, adrenergics, beta-lactam antimicrobials, and resistance mechanisms.",
        position=4,
        final_exam_title="Clinical Pharmacology — Final Exam",
        written_exam_title="Clinical Pharmacology — Written Assessment",
        sheets=(
            DemoSheetSpec(
                slug="demo-pharmacology-autonomic",
                file_name="demo-pharmacology-autonomic.pdf",
                title="Autonomic Nervous System Pharmacology",
                summary="Muscarinic/nicotinic agonists and antagonists, adrenergic receptor signaling, and clinical autonomic therapeutics.",
                position=1,
                pages=(
                    (
                        "Autonomic Receptors & Signal Transduction",
                        (
                            "Sympathetic preganglionic fibers release acetylcholine onto Nn receptors; most postganglionic fibers release norepinephrine onto alpha and beta adrenergic receptors (except sweat glands, which are muscarinic M3).",
                            "G-protein coupling: Alpha-1 and M1/M3 couple to Gq (IP3/DAG -> increased intracellular Ca2+); Alpha-2 and M2 couple to Gi (decreased cAMP); Beta-1, Beta-2, and Beta-3 couple to Gs (increased cAMP).",
                            "Beta-1 receptors drive cardiac chronotropy, inotropy, and renal renin release; Beta-2 receptors mediate bronchodilation, skeletal muscle vasodilation, and uterine relaxation.",
                        ),
                    ),
                    (
                        "Cholinomimetics & Organophosphate Toxicity",
                        (
                            "Direct muscarinic agonists include bethanechol (postoperative urinary retention/ileus) and pilocarpine (glaucoma, xerostomia).",
                            "Reversible acetylcholinesterase inhibitors (neostigmine, pyridostigmine) treat myasthenia gravis; physostigmine crosses the blood-brain barrier to reverse central anticholinergic toxicity.",
                            "Organophosphates irreversibly phosphorylate acetylcholinesterase, causing cholinergic crisis (DUMBELS: Diarrhea, Urination, Miosis, Bronchospasm, Emesis, Lacrimation, Salivation).",
                            "Antidote therapy: Atropine (muscarinic antagonist for bronchorrhea/bradycardia) plus Pralidoxime (2-PAM, regenerates AChE before aging occurs).",
                        ),
                    ),
                    (
                        "Muscarinic Antagonists",
                        (
                            "Atropine competitively blocks muscarinic receptors, increasing heart rate in symptomatic bradycardia, dilating pupils (mydriasis/cycloplegia), and reducing secretions.",
                            "Ipratropium and tiotropium are quaternary inhaled antimuscarinics for COPD/asthma with minimal systemic absorption.",
                            "Anticholinergic toxicity presents with hyperthermia, flushed dry skin, mydriasis, urinary retention, and delirium ('hot as a hare, blind as a bat, dry as a bone, red as a beet, mad as a hatter').",
                        ),
                    ),
                    (
                        "Sympathomimetics & Clinical Vasopressors",
                        (
                            "Norepinephrine (alpha-1 > alpha-2 > beta-1) raises systolic and diastolic BP via vasoconstriction; reflex vagal bradycardia often offsets its direct beta-1 effect.",
                            "Epinephrine stimulates beta-2 at low doses and alpha-1/beta-1 at higher doses; it is first-line therapy for anaphylaxis (reversing bronchospasm and hypotension).",
                            "Albuterol (short-acting beta-2 agonist) provides rapid bronchodilation in acute asthma; phenylephrine (pure alpha-1 agonist) causes vasoconstriction and reflex bradycardia.",
                        ),
                    ),
                    (
                        "Adrenergic Antagonists (Alpha & Beta Blockers)",
                        (
                            "Prazosin and tamsulosin are alpha-1 antagonists used for hypertension/PTSD nightmares and BPH (tamsulosin selectively targets alpha-1A in prostate smooth muscle with less orthostasis).",
                            "Cardioselective beta-1 blockers (metoprolol, atenolol, bisoprolol) reduce heart rate, contractility, and renin secretion with lower risk of bronchospasm than nonselective propranolol.",
                            "Labetalol and carvedilol block both beta and alpha-1 receptors, making them useful in hypertensive emergencies and heart failure.",
                            "Warning: In pheochromocytoma, alpha blockade (phenoxybenzamine) MUST precede beta blockade to avoid unopposed alpha-1 vasoconstriction.",
                        ),
                    ),
                    (
                        "Autonomic Clinical Pearl Summary",
                        (
                            "Beta blockers can mask adrenergic symptoms of hypoglycemia (tachycardia, tremor) in diabetic patients while sweating (muscarinic M3) remains intact.",
                            "Clonidine (central alpha-2 agonist) decreases sympathetic outflow and is used in refractory hypertension and opioid withdrawal.",
                        ),
                    ),
                ),
                questions=(
                    _mcq(
                        "pharm-ans-1",
                        "easy",
                        "ai-sheet",
                        1,
                        "Receptor Signaling",
                        "Which G-protein pathway mediates alpha-1 adrenergic vasoconstriction?",
                        "Gq (IP3/DAG -> increased intracellular Ca2+)",
                        (
                            "Gs (increased cAMP)",
                            "Gi (decreased cAMP)",
                            "Direct ligand-gated sodium channel",
                        ),
                        "Alpha-1 receptors couple to Gq, activating phospholipase C and raising intracellular calcium.",
                    ),
                    _mcq(
                        "pharm-ans-2",
                        "easy",
                        "ai-sheet",
                        4,
                        "Anaphylaxis",
                        "Which sympathomimetic is the first-line emergency treatment for anaphylactic shock?",
                        "Epinephrine",
                        ("Phenylephrine", "Atropine", "Propranolol"),
                        "Epinephrine activates alpha-1 (vasoconstriction), beta-1 (cardiac support), and beta-2 (bronchodilation).",
                    ),
                    _tf(
                        "pharm-ans-3",
                        "easy",
                        "ai-sheet",
                        1,
                        "Sweat Glands",
                        "Sympathetic postganglionic innervation of eccrine sweat glands releases acetylcholine onto M3 muscarinic receptors.",
                        True,
                        "Sweat glands are the classic exception to adrenergic sympathetic postganglionic transmission.",
                    ),
                    _tf(
                        "pharm-ans-4",
                        "easy",
                        "exam",
                        5,
                        "Beta Blockers",
                        "Metoprolol is a beta-1 selective antagonist at standard therapeutic doses.",
                        True,
                        "Cardioselective beta-1 blockers (A-M: atenolol, bisoprolol, esmolol, metoprolol) spare beta-2 receptors at low-moderate doses.",
                    ),
                    _mcq(
                        "pharm-ans-5",
                        "medium",
                        "ai-sheet",
                        2,
                        "Organophosphate Poisoning",
                        "Which two drugs are combined to treat acute organophosphate insecticide poisoning?",
                        "Atropine and pralidoxime (2-PAM)",
                        (
                            "Physostigmine and naloxone",
                            "Neostigmine and flumazenil",
                            "Propranolol and phentolamine",
                        ),
                        "Atropine reverses life-threatening muscarinic secretions/bronchospasm; 2-PAM regenerates AChE at nicotinic and muscarinic sites.",
                    ),
                    _mcq(
                        "pharm-ans-6",
                        "medium",
                        "ai-sheet",
                        4,
                        "Vasopressors",
                        "Infusion of phenylephrine (pure alpha-1 agonist) typically produces which heart rate response?",
                        "Reflex bradycardia via the baroreceptor reflex",
                        (
                            "Direct beta-1 tachycardia",
                            "No change in blood pressure or heart rate",
                            "Atrioventricular nodal acceleration",
                        ),
                        "Pure alpha-1 vasoconstriction raises MAP, triggering vagally mediated reflex bradycardia.",
                    ),
                    _tf(
                        "pharm-ans-7",
                        "medium",
                        "exam",
                        2,
                        "CNS Penetration",
                        "Physostigmine is a tertiary amine capable of crossing the blood-brain barrier to treat central anticholinergic delirium.",
                        True,
                        "Unlike quaternary neostigmine, physostigmine enters the CNS.",
                    ),
                    _mcq(
                        "pharm-ans-8",
                        "medium",
                        "exam",
                        5,
                        "BPH Therapy",
                        "Why does tamsulosin cause less orthostatic hypotension than prazosin in patients with benign prostatic hyperplasia?",
                        "It is selective for alpha-1A receptors in prostatic smooth muscle over vascular alpha-1B receptors",
                        (
                            "It is a beta-2 agonist",
                            "It does not cross the intestinal wall",
                            "It simultaneously blocks M2 receptors",
                        ),
                        "Alpha-1A selectivity relaxes prostatic and bladder neck smooth muscle while sparing vascular tone.",
                    ),
                    _mcq(
                        "pharm-ans-9",
                        "hard",
                        "ai-sheet",
                        5,
                        "Pheochromocytoma",
                        "Why must alpha-adrenergic blockade precede beta-adrenergic blockade before surgery for pheochromocytoma?",
                        "Isolated beta-2 blockade leaves catecholamine-mediated alpha-1 vasoconstriction unopposed, causing hypertensive crisis",
                        (
                            "Beta blockers stimulate catecholamine synthesis directly",
                            "Alpha blockers prevent reflex bradycardia from beta blockers",
                            "Beta blockers irreversibly destroy phenoxybenzamine",
                        ),
                        "Blocking beta-2 vasodilation without alpha-1 blockade precipitates severe paradoxical hypertension.",
                    ),
                    _mcq(
                        "pharm-ans-10",
                        "hard",
                        "exam",
                        6,
                        "Hypoglycemia Masking",
                        "In a diabetic patient taking propranolol, which symptom of acute hypoglycemia remains unmasked?",
                        "Diaphoresis (sweating)",
                        ("Palpitations", "Tremor", "Tachycardia"),
                        "Sweating is mediated by sympathetic cholinergic (M3) receptors and is unaffected by beta blockers.",
                    ),
                    _tf(
                        "pharm-ans-11",
                        "hard",
                        "ai-sheet",
                        2,
                        "Pralidoxime Timing",
                        "Pralidoxime (2-PAM) can reverse organophosphate-inhibited acetylcholinesterase even after enzyme aging has completed.",
                        False,
                        "Once dealkylation ('aging') occurs, the phosphorylated enzyme is permanently inactivated and 2-PAM is ineffective.",
                    ),
                    _mcq(
                        "pharm-ans-12",
                        "hard",
                        "exam",
                        5,
                        "Mixed Blockers",
                        "Which agent blocks both alpha-1 and beta-adrenergic receptors and is proven to reduce mortality in chronic heart failure?",
                        "Carvedilol",
                        ("Atenolol", "Prazosin", "Phenoxybenzamine"),
                        "Carvedilol provides combined alpha-1 and nonselective beta blockade with proven mortality benefit in HFrEF.",
                    ),
                ),
            ),
            DemoSheetSpec(
                slug="demo-pharmacology-antimicrobials",
                file_name="demo-pharmacology-antimicrobials.pdf",
                title="Antimicrobial Mechanisms & Beta-Lactam Spectrum",
                summary="Cell wall synthesis inhibitors, penicillin and cephalosporin generations, beta-lactamase resistance, and clinical adverse effects.",
                position=2,
                pages=(
                    (
                        "Mechanism of Action of Beta-Lactams",
                        (
                            "Beta-lactam antibiotics (penicillins, cephalosporins, carbapenems, monobactams) are bactericidal agents that inhibit bacterial cell wall synthesis.",
                            "They mimic the D-Ala-D-Ala terminus of peptidoglycan and covalently bind penicillin-binding proteins (PBPs, transpeptidases), halting peptidoglycan cross-linking.",
                            "Bacterial killing depends on time above MIC (T > MIC) and activation of bacterial autolysins.",
                            "Three major resistance mechanisms exist: beta-lactamase hydrolysis, altered PBPs (e.g., PBP2a in MRSA via mecA gene), and reduced porin permeability or efflux pumps.",
                        ),
                    ),
                    (
                        "Penicillins & Beta-Lactamase Inhibitors",
                        (
                            "Penicillin G and V target streptococci, syphilis (Treponema pallidum), and oral anaerobes, but are inactivated by staphylococcal beta-lactamase.",
                            "Antistaphylococcal penicillins (nafcillin, oxacillin, flucloxacillin) have bulky side chains protecting the beta-lactam ring against MSSA beta-lactamase, though they do not cover MRSA.",
                            "Aminopenicillins (amoxicillin, ampicillin) add Gram-negative coverage (H. influenzae, E. coli, Listeria, Enterococcus).",
                            "Antipseudomonal penicillins (piperacillin) paired with beta-lactamase inhibitors (tazobactam) provide broad Gram-negative, anaerobic, and Pseudomonas aeruginosa coverage.",
                        ),
                    ),
                    (
                        "Cephalosporin Generations (1st–5th)",
                        (
                            "1st generation (cefazolin, cephalexin): strong Gram-positive cocci coverage (MSSA, streptococci) and surgical prophylaxis.",
                            "2nd generation (cefuroxime, cefoxitin): expanded Gram-negative activity; cefoxitin adds Bacteroides fragilis anaerobic coverage.",
                            "3rd generation (ceftriaxone, cefotaxime, ceftazidime): strong Gram-negative and CNS penetration; ceftazidime specifically covers Pseudomonas aeruginosa.",
                            "4th generation (cefepime): broad Gram-positive and Gram-negative including Pseudomonas; 5th generation (ceftaroline): uniquely binds PBP2a to cover MRSA.",
                        ),
                    ),
                    (
                        "Carbapenems, Aztreonam & Vancomycin",
                        (
                            "Carbapenems (meropenem, imipenem, ertapenem) have the broadest beta-lactam spectrum including ESBL-producing Enterobacterales; imipenem is paired with cilastatin to inhibit renal dehydropeptidase I.",
                            "Aztreonam (monobactam) covers aerobic Gram-negative rods exclusively and has negligible cross-reactivity in penicillin-allergic patients.",
                            "Vancomycin (glycopeptide) binds directly to D-Ala-D-Ala to block transglycosylation and is a cornerstone for MRSA; resistance in VRE occurs via D-Ala-D-Lac substitution.",
                        ),
                    ),
                    (
                        "Protein Synthesis Inhibitors (Overview)",
                        (
                            "30S ribosomal subunit inhibitors: aminoglycosides (bactericidal, aerobic Gram-negatives, nephrotoxic/ototoxic) and tetracyclines (doxycycline, chelates divalent cations, tooth discoloration in young children).",
                            "50S ribosomal subunit inhibitors: macrolides (azithromycin, atypical pneumonia, QT prolongation), clindamycin (anaerobes above the diaphragm, C. difficile risk), and linezolid (MRSA/VRE, thrombocytopenia/serotonin syndrome).",
                        ),
                    ),
                    (
                        "Clinical Toxicity & Stewardship Pearls",
                        (
                            "Rapid vancomycin infusion triggers histamine release from mast cells (vancomycin flushing syndrome), managed by slowing infusion and antihistamines rather than true IgE allergy.",
                            "In dental and medical stewardship, amoxicillin remains first-line for uncomplicated odontogenic infections; clindamycin carries elevated Clostridioides difficile colitis risk.",
                        ),
                    ),
                ),
                questions=(
                    _mcq(
                        "pharm-abx-1",
                        "easy",
                        "ai-sheet",
                        1,
                        "Beta-Lactam Mechanism",
                        "Beta-lactam antibiotics inhibit bacterial cell wall synthesis by binding to which target?",
                        "Penicillin-binding proteins (transpeptidases)",
                        ("30S ribosomal subunit", "DNA gyrase", "Dihydrofolate reductase"),
                        "Beta-lactams covalently acylate PBPs, preventing peptidoglycan cross-linking.",
                    ),
                    _mcq(
                        "pharm-abx-2",
                        "easy",
                        "ai-sheet",
                        3,
                        "MRSA Cephalosporin",
                        "Which cephalosporin uniquely binds PBP2a and provides activity against MRSA?",
                        "Ceftaroline",
                        ("Cefazolin", "Ceftriaxone", "Cefepime"),
                        "Ceftaroline is a 5th-generation cephalosporin with affinity for altered PBP2a.",
                    ),
                    _tf(
                        "pharm-abx-3",
                        "easy",
                        "ai-sheet",
                        4,
                        "Aztreonam",
                        "Aztreonam is active exclusively against aerobic Gram-negative rods and has minimal cross-reactivity in penicillin allergy.",
                        True,
                        "Its monobactam ring lacks cross-allergenicity with bicyclic penicillins.",
                    ),
                    _tf(
                        "pharm-abx-4",
                        "easy",
                        "exam",
                        5,
                        "Tetracyclines",
                        "Tetracyclines inhibit bacterial protein synthesis by binding to the 30S ribosomal subunit.",
                        True,
                        "They block attachment of aminoacyl-tRNA to the ribosomal A-site.",
                    ),
                    _mcq(
                        "pharm-abx-5",
                        "medium",
                        "ai-sheet",
                        4,
                        "Imipenem-Cilastatin",
                        "Why is imipenem co-administered with cilastatin?",
                        "Cilastatin inhibits renal dehydropeptidase I, preventing inactivation of imipenem in renal tubules",
                        (
                            "Cilastatin inhibits bacterial beta-lactamase",
                            "Cilastatin blocks seizure risk in the CNS",
                            "Cilastatin enhances oral bioavailability",
                        ),
                        "Without cilastatin, renal dehydropeptidase I degrades imipenem into nephrotoxic metabolites.",
                    ),
                    _mcq(
                        "pharm-abx-6",
                        "medium",
                        "ai-sheet",
                        4,
                        "Vancomycin Resistance",
                        "Vancomycin-resistant Enterococcus (VRE) evades vancomycin through which biochemical alteration?",
                        "Replacing D-Ala-D-Ala with D-Ala-D-Lac in peptidoglycan precursors",
                        (
                            "Producing extended-spectrum beta-lactamase",
                            "Mutating the 50S ribosomal subunit",
                            "Deleting outer membrane porins",
                        ),
                        "D-Ala-D-Lac removes a critical hydrogen bond required for vancomycin binding.",
                    ),
                    _tf(
                        "pharm-abx-7",
                        "medium",
                        "exam",
                        3,
                        "Antipseudomonal Cephalosporin",
                        "Ceftriaxone provides reliable coverage against Pseudomonas aeruginosa.",
                        False,
                        "Among 3rd-generation agents, ceftazidime (not ceftriaxone) covers Pseudomonas.",
                    ),
                    _mcq(
                        "pharm-abx-8",
                        "medium",
                        "exam",
                        2,
                        "MRSA Resistance",
                        "Methicillin resistance in MRSA is mediated primarily by acquisition of the mecA gene encoding:",
                        "Altered penicillin-binding protein (PBP2a)",
                        (
                            "A carbapenemase enzyme",
                            "An efflux pump for glycopeptides",
                            "Methylated 23S rRNA",
                        ),
                        "PBP2a has low affinity for nearly all beta-lactams except ceftaroline.",
                    ),
                    _mcq(
                        "pharm-abx-9",
                        "hard",
                        "ai-sheet",
                        6,
                        "Vancomycin Infusion Reaction",
                        "A patient develops diffuse erythematous flushing and pruritus 15 minutes into a vancomycin infusion. What is the mechanism and primary management?",
                        "Direct mast cell histamine release; slow the infusion rate and give an antihistamine",
                        (
                            "IgE-mediated anaphylaxis; permanently contraindicate all glycopeptides",
                            "Immune complex serum sickness; start high-dose steroids",
                            "Renal tubular necrosis; begin hemodialysis",
                        ),
                        "Vancomycin flushing syndrome is rate-dependent non-IgE mast cell degranulation.",
                    ),
                    _mcq(
                        "pharm-abx-10",
                        "hard",
                        "exam",
                        5,
                        "Linezolid Toxicity",
                        "A patient taking an SSRI is started on linezolid for VRE bacteremia and develops agitation, hyperreflexia, and clonus. Why?",
                        "Linezolid is a weak monoamine oxidase (MAO) inhibitor that can precipitate serotonin syndrome",
                        (
                            "Linezolid blocks GABA-A receptors",
                            "Linezolid inhibits renal clearance of SSRIs via OAT1",
                            "Linezolid directly stimulates 5-HT2A receptors",
                        ),
                        "Linezolid's MAOI activity interacts with serotonergic agents to cause serotonin syndrome.",
                    ),
                    _tf(
                        "pharm-abx-11",
                        "hard",
                        "ai-sheet",
                        1,
                        "Pharmacodynamics",
                        "Beta-lactam bactericidal efficacy correlates best with the time free drug concentration remains above the MIC (T > MIC).",
                        True,
                        "Beta-lactams exhibit time-dependent killing.",
                    ),
                    _mcq(
                        "pharm-abx-12",
                        "hard",
                        "exam",
                        4,
                        "Carbapenem Spectrum",
                        "Which carbapenem lacks reliable activity against Pseudomonas aeruginosa?",
                        "Ertapenem",
                        ("Meropenem", "Imipenem", "Doripenem"),
                        "Ertapenem has a convenient once-daily half-life but does not cover Pseudomonas or Acinetobacter.",
                    ),
                ),
            ),
        ),
        written_questions=(
            DemoWrittenSpec(
                "explain",
                "discuss",
                1,
                "Explain why alpha-adrenergic blockade must precede beta-adrenergic blockade in the preoperative management of pheochromocytoma.",
                "Blocking beta-2 vasodilatory receptors before blocking alpha-1 receptors leaves catecholamine-driven alpha-1 vasoconstriction unopposed, precipitating severe hypertensive crisis.",
                (
                    (
                        "Unopposed alpha-1 vasoconstriction",
                        50,
                        ("unopposed", "alpha-1", "vasoconstriction"),
                    ),
                    (
                        "Risk of severe hypertensive crisis",
                        50,
                        ("hypertensive", "crisis", "blood pressure"),
                    ),
                ),
            ),
            DemoWrittenSpec(
                "enumerate",
                "mention",
                2,
                "Name the two antidote drugs used together in acute organophosphate poisoning and state the role of each.",
                "Atropine (blocks muscarinic receptors to dry secretions and reverse bronchospasm/bradycardia) and pralidoxime / 2-PAM (regenerates acetylcholinesterase before aging).",
                (
                    ("Atropine for muscarinic blockade", 50, ("atropine", "muscarinic")),
                    (
                        "Pralidoxime / 2-PAM to regenerate AChE",
                        50,
                        ("pralidoxime", "2-pam", "regenerate"),
                    ),
                ),
            ),
            DemoWrittenSpec(
                "complete",
                "complete",
                1,
                "Methicillin resistance in MRSA is mediated by the mecA gene encoding an altered penicillin-binding protein called ___.",
                "PBP2a",
                (("PBP2a", 100, ("pbp2a", "pbp-2a")),),
            ),
            DemoWrittenSpec(
                "explain",
                "discuss",
                1,
                "Explain why imipenem is always co-formulated with cilastatin.",
                "Cilastatin inhibits renal dehydropeptidase I in the proximal tubule, preventing rapid enzymatic inactivation of imipenem and reducing nephrotoxic metabolite formation.",
                (
                    ("Inhibits renal dehydropeptidase I", 50, ("dehydropeptidase", "dhp")),
                    (
                        "Prevents imipenem inactivation / nephrotoxicity",
                        50,
                        ("inactivation", "degradation", "nephrotox"),
                    ),
                ),
            ),
            DemoWrittenSpec(
                "enumerate",
                "mention",
                3,
                "List three major bacterial resistance mechanisms against beta-lactam antibiotics.",
                "Beta-lactamase hydrolysis, altered penicillin-binding proteins (PBPs), and decreased porin permeability or efflux pumps.",
                (
                    ("Beta-lactamase hydrolysis", 34, ("beta-lactamase", "lactamase")),
                    ("Altered PBPs", 33, ("pbp", "penicillin-binding")),
                    ("Porin loss or efflux", 33, ("porin", "efflux", "permeability")),
                ),
            ),
            DemoWrittenSpec(
                "explain",
                "discuss",
                1,
                "Explain why sweating remains a reliable warning sign of hypoglycemia in diabetic patients taking nonselective beta blockers.",
                "Beta blockers mask adrenergic signs like tachycardia and tremor, but eccrine sweat glands are innervated by sympathetic cholinergic fibers acting on M3 muscarinic receptors, which are not blocked by beta antagonists.",
                (
                    (
                        "Sympathetic cholinergic M3 innervation of sweat glands",
                        50,
                        ("cholinergic", "muscarinic", "m3", "acetylcholine"),
                    ),
                    ("Unaffected by beta blockers", 50, ("not blocked", "unmasked", "unaffected")),
                ),
            ),
            DemoWrittenSpec(
                "complete",
                "complete",
                1,
                "Vancomycin-resistant Enterococcus (VRE) replaces the terminal D-Ala-D-Ala peptide with ___.",
                "D-Ala-D-Lac",
                (("D-Ala-D-Lac", 100, ("d-ala-d-lac", "lactate")),),
            ),
            DemoWrittenSpec(
                "explain",
                "discuss",
                1,
                "Explain the mechanism and immediate management of vancomycin flushing syndrome.",
                "Rapid intravenous vancomycin infusion directly triggers non-IgE mast cell histamine release causing flushing and pruritus. Management is slowing the infusion rate and administering an antihistamine.",
                (
                    ("Non-IgE mast cell histamine release", 50, ("histamine", "mast cell")),
                    (
                        "Slow infusion rate and antihistamine",
                        50,
                        ("slow", "infusion", "antihistamine"),
                    ),
                ),
            ),
            DemoWrittenSpec(
                "enumerate",
                "mention",
                2,
                "Name two drug classes that inhibit bacterial protein synthesis at the 30S ribosomal subunit.",
                "Aminoglycosides and tetracyclines.",
                (
                    ("Aminoglycosides", 50, ("aminoglycoside", "gentamicin", "amikacin")),
                    ("Tetracyclines", 50, ("tetracycline", "doxycycline")),
                ),
            ),
            DemoWrittenSpec(
                "complete",
                "complete",
                1,
                "The monobactam antibiotic active exclusively against aerobic Gram-negative rods with minimal penicillin cross-reactivity is ___.",
                "Aztreonam",
                (("Aztreonam", 100, ("aztreonam",)),),
            ),
        ),
    ),
)
