# ruff: noqa: E501
"""Original non-medical demo material for secondary and university students.

These samples belong only to the isolated demo track, not the live curriculum.
Every page contains study notes, a four-option question and a true/false item.
"""

from __future__ import annotations

from dataclasses import replace

from .demo_catalog_data import (
    DemoQuestionSpec,
    DemoSheetSpec,
    DemoSubjectSpec,
    DemoWrittenSpec,
    _mcq,
    _tf,
)

Lesson = tuple[str, str, str, str, tuple[str, str, str], str, bool, str]
Written = tuple[str, str, tuple[tuple[str, int, tuple[str, ...]], ...]]


def _subject(
    slug: str,
    title: str,
    description: str,
    position: int,
    sheet_title: str,
    lessons: tuple[Lesson, ...],
    written: tuple[Written, ...],
) -> DemoSubjectSpec:
    if len(written) not in (10, 20):
        raise ValueError(f"{slug} must contain 10 or 20 written questions")
    pages: list[tuple[str, tuple[str, ...]]] = []
    questions: list[DemoQuestionSpec] = []
    for index, (
        topic,
        notes,
        prompt,
        correct,
        distractors,
        statement,
        truth,
        explanation,
    ) in enumerate(lessons, 1):
        difficulty = ("easy", "easy", "medium", "medium", "hard", "hard")[index - 1]
        pages.append(
            (topic, (notes, "Check your understanding: " + prompt, "Review: " + explanation))
        )
        mcq = _mcq(
            f"{slug}-mcq-{index}",
            difficulty,
            "exam" if index >= 5 else "ai-sheet",
            index,
            topic,
            prompt,
            correct,
            distractors,
            explanation,
        )
        offset = index % 4
        questions.extend(
            (
                replace(mcq, options=mcq.options[offset:] + mcq.options[:offset]),
                _tf(
                    f"{slug}-tf-{index}",
                    difficulty,
                    "exam" if index >= 5 else "ai-sheet",
                    index,
                    topic,
                    statement,
                    truth,
                    explanation,
                ),
            )
        )
    return DemoSubjectSpec(
        slug=slug,
        material_slug=slug,
        title=title,
        description=description,
        position=position,
        final_exam_title=f"{title} — Final Exam",
        written_exam_title=f"{title} — Written Assessment",
        sheets=(
            DemoSheetSpec(
                slug=f"{slug}-sheet",
                file_name=f"{slug}-sheet.pdf",
                title=sheet_title,
                summary=description,
                position=1,
                pages=tuple(pages),
                questions=tuple(questions),
            ),
        ),
        written_questions=tuple(
            DemoWrittenSpec("explain", "discuss", 1, prompt, answer, rubric)
            for prompt, answer, rubric in written
        ),
    )


GENERAL_DEMO_SUBJECTS = (
    _subject(
        "demo-secondary-math",
        "Secondary Mathematics",
        "Secondary school certificate practice: linear and quadratic equations, functions and probability.",
        5,
        "Algebra, Functions and Probability",
        (
            (
                "Linear equations",
                "An equation is balanced by applying the same operation to both sides. For 3x + 6 = 18, subtract 6 then divide by 3 to obtain x = 4.",
                "Solve 2x + 5 = 17.",
                "x = 6",
                ("x = 11", "x = 8", "x = 4"),
                "Subtracting 5 from both sides preserves equality.",
                True,
                "Subtract 5 to get 2x = 12, then divide by 2.",
            ),
            (
                "Slope",
                "Slope is change in y divided by change in x. A line through (1, 2) and (3, 6) rises 4 as x increases 2, so its slope is 2.",
                "Find the slope through (0, 1) and (4, 9).",
                "2",
                ("4", "1/2", "8"),
                "Slope is change in x divided by change in y.",
                False,
                "The slope is (9 - 1)/(4 - 0) = 2.",
            ),
            (
                "Quadratic factoring",
                "If the product of two factors is zero, at least one factor equals zero. x^2 - 5x + 6 factors as (x - 2)(x - 3).",
                "Find the roots of x^2 - 7x + 12 = 0.",
                "3 and 4",
                ("2 and 6", "-3 and -4", "1 and 12"),
                "The roots of a factored quadratic may be obtained by setting each factor to zero.",
                True,
                "The factors are (x - 3)(x - 4), so x = 3 or x = 4.",
            ),
            (
                "Function composition",
                "For f(x) = 2x and g(x) = x + 3, f(g(x)) = 2(x + 3). Composition means substituting the output of one function into the other.",
                "If f(x) = x^2 and g(x) = x + 1, find f(g(2)).",
                "9",
                ("5", "6", "4"),
                "Function composition always commutes.",
                False,
                "First g(2) = 3; then f(3) = 9. Reversing the order can change the result.",
            ),
            (
                "Independent events",
                "For independent events A and B, P(A and B) = P(A) times P(B). Independence means one event does not affect the other's probability.",
                "A fair coin and fair six-sided die are independent. Find P(heads and 6).",
                "1/12",
                ("1/2", "1/6", "2/3"),
                "Independent probabilities are added to find the chance both events happen.",
                False,
                "Multiply 1/2 by 1/6 to obtain 1/12.",
            ),
            (
                "Discriminant",
                "For ax^2 + bx + c = 0, the discriminant b^2 - 4ac determines the number of real roots: positive means two, zero one repeated, negative none.",
                "How many distinct real roots does x^2 + 4x + 5 = 0 have?",
                "0",
                ("1", "2", "4"),
                "A negative discriminant means no real roots.",
                True,
                "The discriminant is 16 - 20 = -4, so there are no real roots.",
            ),
        ),
        (
            (
                "Explain how to solve 3x + 9 = 24.",
                "Subtract 9 from both sides to obtain 3x = 15; divide by 3 to obtain x = 5.",
                (("Subtract 9", 50, ("subtract", "15")), ("x = 5", 50, ("5",))),
            ),
            (
                "Explain the meaning of a negative discriminant.",
                "It means the quadratic has no real roots.",
                (("No real roots", 100, ("no real", "not real")),),
            ),
            (
                "Calculate and explain the slope through (1,2) and (5,14).",
                "Change in y is 12, change in x is 4, so slope is 3.",
                (("Changes", 50, ("12", "4")), ("Slope", 50, ("3",))),
            ),
            (
                "Explain why independent probabilities are multiplied for both events.",
                "Each event retains its probability when the other occurs, so the joint probability is the product.",
                (
                    ("Independence", 50, ("independent", "unchanged")),
                    ("Product", 50, ("multiply", "product")),
                ),
            ),
            (
                "Solve 5x - 8 = 17 and explain each operation.",
                "Add 8 to both sides to obtain 5x = 25, then divide both sides by 5; x = 5.",
                (("Balance", 50, ("add", "25")), ("Solution", 50, ("5",))),
            ),
            (
                "Find the slope of the line through (-1, 1) and (3, 9).",
                "The change in y is 8 and the change in x is 4; slope equals 8/4 = 2.",
                (("Differences", 50, ("8", "4")), ("Slope", 50, ("2",))),
            ),
            (
                "Factor x^2 - 9x + 20 and find its roots.",
                "Factor as (x - 4)(x - 5). Setting each factor to zero gives x = 4 or x = 5.",
                (("Factors", 50, ("4", "5")), ("Roots", 50, ("zero", "root"))),
            ),
            (
                "Let f(x) = 3x and g(x) = x - 2. Explain how to calculate f(g(5)).",
                "First g(5) = 3; then f(3) = 9.",
                (("Inner value", 50, ("3",)), ("Composition", 50, ("9",))),
            ),
            (
                "Two independent fair coins are tossed. Calculate the probability of two heads.",
                "Each head has probability 1/2, so multiply to get 1/4.",
                (
                    ("Individual probabilities", 50, ("1/2", "half")),
                    ("Joint probability", 50, ("1/4", "quarter")),
                ),
            ),
            (
                "Use the discriminant to describe the real roots of x^2 - 2x + 1 = 0.",
                "The discriminant is 4 - 4 = 0, so there is one repeated real root.",
                (("Discriminant", 50, ("0", "zero")), ("Root count", 50, ("repeated", "one"))),
            ),
        ),
    ),
    _subject(
        "demo-secondary-physics",
        "Secondary Physics",
        "Secondary school certificate practice: motion, forces, energy and electricity.",
        6,
        "Mechanics and Electric Circuits",
        (
            (
                "Speed and velocity",
                "Average speed is total distance divided by elapsed time. Average velocity uses displacement instead. A runner returning to the starting point has zero displacement.",
                "A cyclist travels 120 m in 20 s. What is average speed?",
                "6 m/s",
                ("24 m/s", "0.17 m/s", "2400 m/s"),
                "A round trip can have nonzero distance and zero displacement.",
                True,
                "Speed = 120/20 = 6 m/s; displacement tracks the net change in position.",
            ),
            (
                "Acceleration",
                "Acceleration is change in velocity divided by time. It has units m/s^2. Uniform acceleration means equal velocity changes in equal time intervals.",
                "Velocity rises from 2 to 14 m/s in 4 s. Find acceleration.",
                "3 m/s^2",
                ("4 m/s^2", "12 m/s^2", "16 m/s^2"),
                "Acceleration is measured in metres per second.",
                False,
                "The velocity change is 12 m/s, divided by 4 s gives 3 m/s^2.",
            ),
            (
                "Newton's second law",
                "The net force on a constant-mass body equals mass times acceleration. Multiple forces must be combined with their directions.",
                "A 2 kg object experiences a net force of 10 N. Find acceleration.",
                "5 m/s^2",
                ("20 m/s^2", "2 m/s^2", "10 m/s^2"),
                "With zero net force, acceleration is zero.",
                True,
                "F = ma; a = 10/2 = 5 m/s^2.",
            ),
            (
                "Work and energy",
                "When a constant force is parallel to displacement, work equals force times distance. Kinetic energy is one half of mass times speed squared.",
                "How much work does a 4 N force do over 3 m in its direction?",
                "12 J",
                ("7 J", "1.33 J", "0 J"),
                "Doubling speed doubles kinetic energy.",
                False,
                "Work is 4 times 3 = 12 J; kinetic energy depends on the square of speed.",
            ),
            (
                "Ohm's law",
                "For an ohmic resistor at a fixed temperature, voltage equals current times resistance. Current in amperes can be found by dividing voltage by resistance.",
                "A 12 V supply is across a 4 ohm resistor. Find current.",
                "3 A",
                ("48 A", "8 A", "16 A"),
                "Increasing resistance at fixed voltage increases current.",
                False,
                "I = V/R = 12/4 = 3 A; larger resistance decreases current at fixed voltage.",
            ),
            (
                "Series and power",
                "Resistances in series add. Current is the same through series elements. Electrical power is voltage times current.",
                "Two 3 ohm resistors in series connect to 12 V. Find source power.",
                "24 W",
                ("12 W", "6 W", "72 W"),
                "In a simple series circuit, the same current passes through both resistors.",
                True,
                "Total resistance = 6 ohms, current = 2 A, power = 12 times 2 = 24 W.",
            ),
        ),
        (
            (
                "Distinguish average speed and average velocity.",
                "Speed uses total distance and velocity uses displacement, both divided by elapsed time.",
                (("Distance", 50, ("distance",)), ("Displacement", 50, ("displacement",))),
            ),
            (
                "A 5 kg body accelerates at 2 m/s^2. Explain how to calculate net force.",
                "F = ma = 5 times 2 = 10 N.",
                (("Formula", 50, ("mass", "ma")), ("Force", 50, ("10",))),
            ),
            (
                "Explain why doubling speed quadruples kinetic energy.",
                "Kinetic energy is proportional to the square of speed; 2 squared is 4.",
                (("Square of speed", 50, ("square", "squared")), ("Fourfold", 50, ("4", "four"))),
            ),
            (
                "Calculate current through a 6 ohm resistor at 18 V.",
                "I = V/R = 18/6 = 3 A.",
                (("Formula", 50, ("v/r", "divide", "resistance")), ("Current", 50, ("3",))),
            ),
            (
                "A walker travels 90 m in 15 s. Calculate the average speed.",
                "Average speed is distance divided by time: 90/15 = 6 m/s.",
                (("Formula", 50, ("distance", "time")), ("Speed", 50, ("6",))),
            ),
            (
                "Velocity changes from 4 to 16 m/s in 6 s. Calculate uniform acceleration.",
                "The velocity change is 12 m/s. Divide by 6 s to obtain 2 m/s^2.",
                (("Change", 50, ("12",)), ("Acceleration", 50, ("2",))),
            ),
            (
                "A 3 kg object experiences a 12 N net force. Explain its acceleration.",
                "Newton's second law gives a = F/m = 12/3 = 4 m/s^2.",
                (("Relationship", 50, ("force", "mass")), ("Result", 50, ("4",))),
            ),
            (
                "A constant 7 N force moves an object 5 m along its direction. Calculate work.",
                "Work equals force times distance: 7 times 5 = 35 J.",
                (("Formula", 50, ("force", "distance")), ("Work", 50, ("35",))),
            ),
            (
                "A 10 V supply is connected to a 5 ohm resistor. Calculate current.",
                "Ohm's law rearranges to I = V/R, so current is 2 A.",
                (("Relationship", 50, ("v/r", "divide")), ("Current", 50, ("2",))),
            ),
            (
                "Two 4 ohm resistors are in series across 16 V. Explain the source power.",
                "Total resistance is 8 ohms, current is 2 A, and power is 16 times 2 = 32 W.",
                (("Resistance and current", 50, ("8", "2")), ("Power", 50, ("32",))),
            ),
        ),
    ),
    _subject(
        "demo-university-statistics",
        "University Statistics",
        "Introductory university study: descriptive statistics, uncertainty and interpretation.",
        7,
        "Introduction to Data and Statistical Thinking",
        (
            (
                "Variables",
                "Quantitative variables are numerical measurements. Categorical variables describe groups. Counts are discrete, while measured lengths may be continuous.",
                "Which variable is categorical?",
                "Preferred study method",
                ("Age in years", "Height in cm", "Number of pages"),
                "A count of books is a discrete quantitative variable.",
                True,
                "Study method names are categories; numerical counts are quantitative.",
            ),
            (
                "Mean and median",
                "The mean is the sum divided by the number of observations. The median is the middle value after ordering, or the average of the two middle values.",
                "Find the median of 2, 4, 9, 11, 30.",
                "9",
                ("11", "30", "4"),
                "A very large outlier may affect the mean more than the median.",
                True,
                "The third value is 9. The mean includes every value and is sensitive to extremes.",
            ),
            (
                "Spread",
                "The range is maximum minus minimum. Standard deviation describes typical deviation from the mean; it is zero only if all values are equal.",
                "Find the range of 3, 7, 8, 15.",
                "12",
                ("8", "15", "4"),
                "Equal observations have nonzero standard deviation.",
                False,
                "15 - 3 = 12. Equal observations have no deviations from their mean.",
            ),
            (
                "Sampling",
                "A random sample gives population members a known chance of selection. A convenience sample may be biased if accessibility is related to the outcome.",
                "Which method reduces selection bias?",
                "Random selection from the target population",
                (
                    "Only asking friends",
                    "Only asking top performers",
                    "Only asking volunteers in one class",
                ),
                "A larger biased sample automatically removes selection bias.",
                False,
                "Random selection from the target population better supports representativeness.",
            ),
            (
                "Confidence intervals",
                "A confidence interval describes uncertainty using a procedure that, over repeated samples, captures the true parameter at its stated confidence rate under assumptions.",
                "What does a narrower interval usually indicate under the same method?",
                "Greater precision",
                ("Larger measurement units", "Proof of no bias", "Guaranteed accuracy"),
                "Precision alone guarantees absence of bias.",
                False,
                "Narrower intervals indicate less sampling uncertainty; methodology may still be biased.",
            ),
            (
                "Correlation",
                "Correlation summarizes linear association between quantitative variables. A strong correlation can result from common causes and does not establish causality.",
                "A study finds that study time and scores correlate positively. What can be concluded?",
                "Higher study time is associated with higher scores",
                (
                    "Study time alone causes all score differences",
                    "Scores determine hours for every student",
                    "The variables are unrelated",
                ),
                "Correlation alone proves that changing one variable causes change in the other.",
                False,
                "An association is not by itself evidence of a causal effect.",
            ),
        ),
        (
            (
                "Explain the difference between mean and median.",
                "The mean uses the sum divided by count; median uses ordered central value.",
                (("Mean", 50, ("sum", "divide")), ("Median", 50, ("middle", "ordered"))),
            ),
            (
                "Explain why a large convenience sample may still be biased.",
                "Selection may systematically underrepresent part of the population; sample size does not remove that bias.",
                (
                    ("Underrepresentation", 50, ("bias", "represent")),
                    ("Size limitation", 50, ("size", "systematic")),
                ),
            ),
            (
                "What is the range of 5, 7, 10, 19? Explain.",
                "The range is 19 - 5 = 14.",
                (("Maximum minus minimum", 50, ("19", "5")), ("Range", 50, ("14",))),
            ),
            (
                "Explain why correlation is not sufficient for causation.",
                "A third variable or reverse causality may explain an observed association.",
                (
                    ("Alternative cause", 50, ("third", "confound", "reverse")),
                    ("Association", 50, ("association", "correlation")),
                ),
            ),
            (
                "Classify number of books and preferred course format as variable types.",
                "Number of books is discrete quantitative; preferred course format is categorical.",
                (
                    ("Book count", 50, ("discrete", "quantitative")),
                    ("Course format", 50, ("categorical",)),
                ),
            ),
            (
                "Find the mean and median of 2, 4, 6, 8, 10.",
                "Sum is 30; mean is 6. The third ordered value is 6, the median.",
                (("Mean", 50, ("30", "6")), ("Median", 50, ("middle", "third", "6"))),
            ),
            (
                "Explain what a standard deviation of zero says about a set of observations.",
                "All observations are equal to their mean, so there is no spread around the mean.",
                (
                    ("Equal values", 50, ("equal", "same")),
                    ("No spread", 50, ("no spread", "zero deviation")),
                ),
            ),
            (
                "Describe a random sampling method for a class of 30 students.",
                "Assign each student a number and select numbers randomly without favoring a subgroup.",
                (
                    ("Numbered population", 50, ("number", "student")),
                    ("Random selection", 50, ("random",)),
                ),
            ),
            (
                "Compare confidence interval width when the same method gives a narrower interval.",
                "A narrower interval indicates greater precision, but does not rule out bias.",
                (("Precision", 50, ("precision",)), ("Bias caveat", 50, ("bias",))),
            ),
            (
                "A positive association is found between practice time and scores. State a valid conclusion.",
                "More practice time is associated with higher scores; causation requires further evidence.",
                (
                    ("Association", 50, ("associated", "association")),
                    ("Causal limit", 50, ("causation", "causal")),
                ),
            ),
        ),
    ),
    _subject(
        "demo-university-computing",
        "University Computer Science",
        "Introductory university study: algorithms, control flow, data structures and complexity.",
        8,
        "Programming and Algorithm Fundamentals",
        (
            (
                "Algorithms",
                "An algorithm is a finite sequence of well-defined steps for solving a problem. Its inputs, outputs and stopping condition must be clear.",
                "Which property is essential for a terminating algorithm?",
                "A defined stopping condition",
                ("A graphical interface", "Cloud storage", "A specific brand of computer"),
                "An algorithm can be described without a particular programming language.",
                True,
                "An algorithm is an abstract procedure with defined steps and termination.",
            ),
            (
                "Conditionals",
                "A conditional chooses a branch according to a Boolean expression. A comparison such as x > 5 is true only when x exceeds five.",
                "If x = 4, what is the result of x > 5?",
                "False",
                ("True", "5", "4"),
                "A conditional can choose between different operations.",
                True,
                "Four is not greater than five, so the Boolean result is false.",
            ),
            (
                "Loops",
                "A loop repeats a block while a condition holds or over a specified collection. A counter often tracks repetitions.",
                "A loop adds 2 to a total initially zero, four times. Find the final total.",
                "8",
                ("4", "6", "16"),
                "Every loop necessarily runs forever.",
                False,
                "Four additions of two produce eight; a finite loop stops.",
            ),
            (
                "Arrays and searching",
                "An array stores ordered elements. A linear search checks each element until the target is found or the collection ends. Searching an unsorted array may require all elements.",
                "What is the worst-case number of checks for linear search in an array of 10 elements?",
                "10",
                ("1", "2", "5"),
                "Linear search can inspect every element when the target is absent.",
                True,
                "An absent target requires checking each of the ten elements.",
            ),
            (
                "Complexity",
                "Big-O notation describes growth with input size. Traversing every element once is O(n); comparing every pair with nested loops is generally O(n^2).",
                "Which growth rate describes a single traversal of n elements?",
                "O(n)",
                ("O(1)", "O(n^2)", "O(2^n)"),
                "O(n^2) generally grows more slowly than O(n) as n increases.",
                False,
                "A single traversal has work proportional to n; quadratic work grows faster.",
            ),
            (
                "Testing",
                "Test cases compare actual results with expected results. Boundary values and empty inputs can reveal defects missed by typical examples.",
                "Which test is useful for a function returning the maximum of a list?",
                "An explicit empty-list behavior test",
                (
                    "Changing screen brightness",
                    "Renaming all files",
                    "Testing only the same successful example",
                ),
                "A successful test on one input proves that a function is correct for every input.",
                False,
                "Boundary and empty cases test behavior outside typical paths; one example cannot prove general correctness.",
            ),
        ),
        (
            (
                "Explain the purpose of a stopping condition.",
                "It specifies when an algorithm finishes, preventing unintended indefinite repetition.",
                (("Termination", 100, ("stop", "finish", "terminate")),),
            ),
            (
                "Explain how linear search works.",
                "Inspect elements one by one until the target is found or the collection ends.",
                (
                    ("Sequential checks", 50, ("each", "one by one")),
                    ("Stopping", 50, ("found", "end")),
                ),
            ),
            (
                "Explain why nested traversal of n items can be O(n^2).",
                "Each of n outer iterations executes n inner iterations, giving n times n operations.",
                (
                    ("Nested iterations", 50, ("inner", "outer")),
                    ("Quadratic", 50, ("n times n", "n^2", "quadratic")),
                ),
            ),
            (
                "Explain the value of testing boundary inputs.",
                "Boundary inputs can expose defects not seen in ordinary inputs, such as empty collections or extreme values.",
                (
                    ("Defect detection", 50, ("defect", "error", "bug")),
                    ("Boundary example", 50, ("empty", "extreme", "edge")),
                ),
            ),
            (
                "Describe the inputs, output and stopping condition of an algorithm that adds two integers.",
                "Input two integers, add them, output their sum, then stop.",
                (
                    ("Input and output", 50, ("integers", "sum")),
                    ("Termination", 50, ("stop", "finish")),
                ),
            ),
            (
                "Explain the result of the Boolean expression x > 5 when x = 7.",
                "The comparison is true because 7 is greater than 5.",
                (("Comparison", 50, ("greater", "7")), ("Result", 50, ("true",))),
            ),
            (
                "A loop starts at total = 0 and adds 3 a total of five times. Calculate the result.",
                "Five repetitions of adding 3 produce 15.",
                (("Repetitions", 50, ("five", "5")), ("Total", 50, ("15",))),
            ),
            (
                "Describe the maximum number of checks needed by linear search of an unsorted array with 8 elements.",
                "If the target is last or absent, all eight elements may need to be checked.",
                (("Worst case", 50, ("last", "absent")), ("Check count", 50, ("8", "eight"))),
            ),
            (
                "Compare the growth of a single traversal and a pairwise traversal as n increases.",
                "A single traversal grows as O(n), while examining all pairs grows as O(n^2). The latter grows faster.",
                (("Linear", 50, ("o(n)", "linear")), ("Quadratic", 50, ("o(n^2)", "quadratic"))),
            ),
            (
                "Give a boundary test for a function that returns the maximum value of a list.",
                "Use an empty list to verify the specified error or empty-input behavior.",
                (
                    ("Input", 50, ("empty",)),
                    ("Expected behavior", 50, ("error", "behavior", "behaviour")),
                ),
            ),
        ),
    ),
)
