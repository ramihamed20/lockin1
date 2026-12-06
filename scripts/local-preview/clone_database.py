"""Keep the prior preview database intact when testing a release's migrations."""

import re
import sys

import psycopg
from psycopg import sql

source, destination = sys.argv[1:]
preview_name = r"lockin_preview_[a-z0-9_]+"
if not re.fullmatch(preview_name, destination) or (
    source != "lockin_branch_016_tunnel" and not re.fullmatch(preview_name, source)
):
    raise SystemExit("Only local preview databases can be cloned.")
with psycopg.connect(
    host="127.0.0.1", port=55432, user="lockin", dbname="postgres", autocommit=True
) as connection:
    connection.execute(
        sql.SQL("CREATE DATABASE {} TEMPLATE {}").format(
            sql.Identifier(destination), sql.Identifier(source)
        )
    )
