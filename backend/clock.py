"""What day it is for the user: the day in Oslo.

The server runs in UTC, so its own date is yesterday from midnight to 01:00 or
02:00 in Norway. Every module behind the API asks here, and calls
clock.today() through the module, so a test or the demo changes the day in one
place.
"""

from datetime import date, datetime, timezone

import limits


def today(now: datetime | None = None) -> date:
    now = now or datetime.now(timezone.utc)
    return (now + limits.oslo_offset(now)).date()
