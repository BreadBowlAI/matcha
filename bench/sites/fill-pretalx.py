"""Makes a conference in a new pretalx, with its own code: 1,300 talks by 200 people, in all states.

It runs inside of pretalx, with the settings of its copy. See setup.py.
"""

import datetime
import random

import django

django.setup()

from django_scopes import scope, scopes_disabled  # noqa: E402
from pretalx.common.models.settings import GlobalSettings  # noqa: E402
from pretalx.event.domain.event import create_event  # noqa: E402
from pretalx.event.domain.organiser import create_organiser_with_team  # noqa: E402
from pretalx.person.domain.user import create_user  # noqa: E402
from pretalx.person.models import SpeakerProfile  # noqa: E402
from pretalx.submission.models import Submission, SubmissionType, SubmitterAccessCode, Tag, Track  # noqa: E402

draw = random.Random("a conference about gardens")
FIRST = (
    "Mira Tomas Ines Jakob Lena Omar Paula Nils Rosa Viktor Hanna Emil Sara Anton Clara Jonas Nora Felix Ida Pavel".split()
)
LAST = "Berg Silva Novak Haas Lindt Moreau Costa Weiss Falk Brandt Rossi Keller Ortiz Vogel Maier Dahl Sato Klein Roth Engel".split()
HOW = ["Growing", "Saving", "Drying", "Painting", "Trading", "Measuring", "Mapping", "Moving", "Naming", "Sharing"]
WHAT = [
    "old roses",
    "wild garlic",
    "city trees",
    "green roofs",
    "tea plants",
    "moss",
    "pear trees",
    "seed banks",
    "ferns",
    "herbs",
]
WHERE = [
    "in cold towns",
    "on a small balcony",
    "without water",
    "by the sea",
    "for schools",
    "at night",
    "in winter",
    "with children",
]
STATES = ["submitted"] * 12 + ["accepted"] * 4 + ["rejected"] * 3 + ["confirmed"]

# Nothing leaves this computer.
known = GlobalSettings().settings
known.set("update_check_enabled", False)
known.set("update_check_ack", True)
with scopes_disabled():
    ada = create_user(email="ada@example.org", name="Ada", password="tea-and-toast-42", locale="en", timezone="UTC")
    ada.is_administrator = ada.is_staff = True
    ada.save()
    organiser, team = create_organiser_with_team(name="Garden People", slug="gardens", users=[ada])
    event = create_event(
        organiser=organiser,
        locales=["en"],
        name="Garden Days",
        slug="garden",
        is_public=True,
        date_from=datetime.date(2027, 9, 6),
        date_to=datetime.date(2027, 9, 10),
        timezone="UTC",
        email="garden@example.org",
        locale="en",
    )
with scope(event=event):
    team.limit_events.add(event)
    event.cfp.deadline = datetime.datetime(2027, 6, 1, 12, tzinfo=datetime.UTC)
    event.cfp.save()
    kinds = [event.cfp.default_type, SubmissionType.objects.create(event=event, name="Workshop", default_duration=90)]
    names = ["Trees", "Balconies", "Seeds", "Water", "Soil", "Cities"]
    tracks = [Track.objects.create(event=event, name=name, color="#3aa57c") for name in names]
    for name in ("for beginners", "needs a projector", "outside"):
        Tag.objects.create(event=event, tag=name, color="#5c3aa5")
    for at in range(5):
        SubmitterAccessCode.objects.create(event=event, code=f"FRIEND{at}X{draw.randint(1000, 9999)}", maximum_uses=at + 1)
    people = []
    for at in range(200):
        name = f"{draw.choice(FIRST)} {draw.choice(LAST)}"
        user = create_user(email=f"speaker{at}@example.org", name=name, locale="en", timezone="UTC")
        people.append(SpeakerProfile.objects.create(user=user, event=event, name=name, biography=f"{name} has a garden."))
    for _ in range(1300):
        title = f"{draw.choice(HOW)} {draw.choice(WHAT)} {draw.choice(WHERE)}"
        talk = Submission.objects.create(
            event=event,
            title=title,
            submission_type=draw.choice(kinds),
            track=draw.choice(tracks),
            state=draw.choice(STATES),
            abstract=f"{title}: what we learned in {draw.randint(2, 30)} years.",
            internal_notes=f"Ask about row {draw.randint(1, 90)}." if draw.random() < 0.3 else "",
            content_locale="en",
        )
        talk.speakers.add(draw.choice(people))
print("filled")
