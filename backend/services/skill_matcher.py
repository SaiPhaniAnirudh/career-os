import re

# High-signal 2-character technical keywords preserved during tokenization
_SHORT_TECH_TOKENS = {
    "ai", "bi", "c#", "cd", "ci", "db", "dl", "go", "js", "ml", "os", "qa",
    "r", "s3", "ts", "ui", "ux",
}

# Normalization map for common technical synonyms/variants
_SKILL_ALIASES = {
    "reactjs": "react",
    "react.js": "react",
    "vuejs": "vue",
    "vue.js": "vue",
    "nextjs": "next.js",
    "nodejs": "node.js",
    "node": "node.js",
    "postgres": "postgresql",
    "k8s": "kubernetes",
    "py": "python",
    "golang": "go",
    "ts": "typescript",
    "js": "javascript",
    "csharp": "c#",
    "cplusplus": "c++",
    "restful": "rest",
    "apis": "api",
    "microservices": "microservice",
    "llms": "llm",
    "containers": "docker",
    "pipelines": "pipeline",
    "databases": "database",
    "algorithms": "algorithm",
    "systems": "system",
}

# Multi-word technical skills detected via whole-phrase matching
_TECH_PHRASES = (
    "system design",
    "distributed systems",
    "machine learning",
    "deep learning",
    "natural language processing",
    "computer vision",
    "rest api",
    "ci/cd",
    "unit testing",
    "cloud architecture",
    "data structures",
    "react native",
    "spring boot",
    "tailwind css",
    "prompt engineering",
    "data engineering",
    "full stack",
    "full-stack",
)

_STOPWORDS = {
    # Common English stopwords
    "the", "and", "a", "an", "to", "of", "in", "on", "for", "with", "is", "are",
    "was", "were", "be", "been", "being", "have", "has", "had", "do", "does", "did",
    "as", "at", "by", "or", "this", "that", "these", "those", "from", "up", "out",
    "into", "over", "after", "before", "between", "under", "again", "further", "then",
    "once", "here", "there", "when", "where", "why", "how", "all", "any", "both",
    "each", "few", "more", "most", "other", "some", "such", "no", "nor", "not",
    "only", "own", "same", "so", "than", "too", "very", "can", "will", "just", "should",
    "now", "you", "your", "we", "our", "us", "they", "their", "them", "who", "whom",
    "may", "might", "could", "would", "shall", "via", "per", "etc", "within", "using", "used",
    # Common job description boilerplate
    "about", "across", "also", "ability", "able", "apply", "applicant", "applicants",
    "benefit", "benefits", "best", "build", "building", "built", "candidate", "candidates",
    "career", "company", "create", "creating", "culture", "degree", "description",
    "develop", "developing", "drive", "driving", "duty", "duties", "employee", "employees",
    "employer", "ensure", "environment", "equal", "experience", "experienced", "fast",
    "full", "good", "great", "help", "helping", "high", "include", "includes", "including",
    "job", "jobs", "join", "joining", "key", "knowledge", "lead", "leading", "level",
    "looking", "make", "made", "manage", "managing", "must", "need", "needed", "needs",
    "new", "offer", "offers", "offering", "paced", "part", "people", "plus", "position",
    "positions", "preferred", "provide", "provides", "providing", "qualification",
    "qualifications", "qualified", "related", "requirement", "requirements", "require",
    "required", "responsibility", "responsibilities", "responsible", "role", "roles",
    "salary", "seek", "seeking", "skill", "skills", "strong", "successful", "support",
    "take", "team", "teams", "understand", "understanding", "well", "work", "working",
    "works", "workplace", "year", "years",
}


_CICD_RE = re.compile(r"\bci\s*/\s*cd\b")
_WORD_RE = re.compile(r"(?:\.net|[a-zA-Z][a-zA-Z0-9+.#]*)")
_PHRASE_RE = re.compile(
    r"(?<![a-z0-9])(" + "|".join(re.escape(p) for p in _TECH_PHRASES) + r")(?![a-z0-9])"
)


def normalize_token(token):
    cleaned = (token or "").strip().lower().rstrip(".,;:!?")
    return _SKILL_ALIASES.get(cleaned, cleaned)


def extract_skills(text):
    """Extracts normalized technical tokens and key phrases from resume/JD text."""
    if not text:
        return set()

    lowered = text.lower()
    normalized = _CICD_RE.sub("ci cd", lowered)
    words = _WORD_RE.findall(normalized)

    tokens = set()
    for w in words:
        cleaned = w.rstrip(".,;:!?")
        if not cleaned or cleaned in _STOPWORDS:
            continue
        norm = _SKILL_ALIASES.get(cleaned, cleaned)
        if norm in _STOPWORDS:
            continue
        if cleaned in _SHORT_TECH_TOKENS or norm in _SHORT_TECH_TOKENS or len(norm) > 2:
            tokens.add(norm)

    for match in _PHRASE_RE.finditer(lowered):
        phrase = match.group(1)
        canonical = "full stack" if phrase == "full-stack" else phrase
        tokens.add(canonical)

    return tokens


def score_skill_overlap(resume_skills, target_skills):
    """Computes match percentage (0-100), matched list, and missing list using normalized skills."""
    r_set = {normalize_token(s) for s in (resume_skills or []) if normalize_token(s)}
    t_set = {normalize_token(s) for s in (target_skills or []) if normalize_token(s)}
    if not t_set:
        return 0.0, [], []
    overlap = r_set & t_set
    score = round(100.0 * len(overlap) / len(t_set), 1)
    return score, sorted(overlap), sorted(t_set - r_set)
