#!/usr/bin/env python3
"""An invented family large enough to judge a design. Nobody in it exists.

    scripts/sample_archive.py <folder>                    an app folder with the project in it
    scripts/sample_archive.py --web frontend/mockup/data  the same as JSON with web pictures

Start the app on it with scripts/try-looks.sh. Both outputs are the same on every run, and a
second run replaces the first. The web data goes through the filter of the family hub
(`backend/hub_package.py`), so what is private stays out of it.

Five generations. Eszter is the starting person, her grandparents give the four lines:

    Példaházy Gábor ── Mintavölgyi Anna     Képzeletfy Ödön ── Meseszőllősy Judit
                    István ──────────────────────────── Mária
                                     Eszter
"""

import argparse
import hashlib
import json
import os
import random
import re
import shutil
import sys
import tempfile
import unicodedata
import uuid
import zipfile
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "scripts")]

import numpy as np
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

import sample_pictures as pics
from backend import database as d       # only the models: this does not open a project

PROJECT_ID = "minta_csalad"
TITLE = "Példaházy család (minta)"
START = "eszter"
NAMESPACE = uuid.UUID("0b0f2b52-6c0e-4d0e-9d54-5a3b1f0c7e11")
WRITTEN = "2024-11-02T18:30:00"         # when everything was entered
MTIME = 1_730_000_000
PRIVATE = {"titusz", "ottokar"}       # the tests look for these

PELDA, MINTAS, VAR, KOHELY, SZOLLOS = (
    "Mesefalva, Példa vármegye, Magyarország", "Nagymintás, Példa vármegye, Magyarország",
    "Képzeltvár, Rege vármegye, Magyarország", "Tűzkőhely, Rege vármegye, Magyarország",
    "Meseszőllős, Monda vármegye, Magyarország")

# key, last, first, middle, sex, birth date, birth place, death date, death place, occupation, more
PEOPLE = [
    # first generation
    ("ambrus", "Példaházy", "Ambrus", None, "M", "1871-04-07", PELDA, "1944-02-19", PELDA, "vincellér", {"religion": "református", "burial_date": "1944-02-22", "burial_place": PELDA}),
    ("borbala", "Felhővári", "Borbála", None, "F", "1876-12-04", PELDA, "1951-09-30", PELDA, "gazdasszony", {"christening_date": "1876-12-10", "christening_place": PELDA}),
    ("kelemen", "Mintavölgyi", "Kelemen", None, "M", "1874-11-23", MINTAS, "1916-08-14", "ismeretlen helyen", "kovácsmester", {"cause_of_death": "elesett a fronton"}),
    ("rozalia", "Papírhegyi", "Rozália", "Teréz", "F", "1880", MINTAS, "1962-01-05", MINTAS, "varrónő", {"nickname": "Rozi néni"}),
    ("dome", "Képzeletfy", "Döme", None, "M", "1878-05-30", VAR, "1949-10-11", VAR, "patikus", {"title": "Dr.", "education": "gyógyszerész"}),
    ("hermina", "Álomszegi", "Hermina", "Karolina Auguszta", "F", "1883-01-17", VAR, "1970-03-08", VAR, "zongoratanár", {}),
    ("lorinc", "Meseszőllősy", "Lőrinc", None, "M", "1870", SZOLLOS, "1938-06-21", SZOLLOS, "molnár", {}),
    ("terezia", "Sehonnai", "Terézia", None, "F", None, None, None, None, None, {}),
    # second generation
    ("piroska", "Példaházy", "Piroska", None, "F", "1901-01-18", PELDA, "1988-07-02", MINTAS, "postáskisasszony", {}),
    ("menyhert", "Délibábos", "Menyhért", None, "M", "1896-01-06", KOHELY, "1969-04-15", MINTAS, "állomásfőnök", {}),
    ("gabor", "Példaházy", "Gábor", None, "M", "1905-03-24", PELDA, "1983-11-09", PELDA, "asztalosmester", {"religion": "református", "education": "ipariskola", "burial_date": "1983-11-14", "burial_place": PELDA}),
    ("vendel", "Példaházy", "Vendel", None, "M", "1909-10-20", PELDA, "1943", None, "erdész", {"cause_of_death": "eltűnt"}),
    ("kalman", "Mintavölgyi", "Kálmán", None, "M", "1903-10-13", MINTAS, "1978-02-26", MINTAS, "kovács", {}),
    ("etelka", "Tündérkerti", "Etelka", None, "F", "1908-02-05", KOHELY, "1990-05-19", MINTAS, None, {}),
    ("anna", "Példaházyné Mintavölgyi", "Anna", "Mária Erzsébet", "F", "1911-07-26", MINTAS, "1996-12-28", PELDA, "tanítónő", {"nickname": "Annuska", "religion": "római katolikus", "education": "tanítóképző", "christening_date": "1911-08-02", "christening_place": MINTAS}),
    ("sarolta", "Mintavölgyi", "Sarolta", None, "F", "1914-03-02", MINTAS, "1915-01-11", MINTAS, None, {}),
    ("odon", "Képzeletfy", "Ödön", None, "M", "1908-11-16", VAR, "1991-06-04", VAR, "térképész", {"education": "műegyetem", "nationality": "magyar"}),
    ("ilona", "Csillagszóró", "Ilona", None, "F", "1912-08-18", KOHELY, "1941-12-03", VAR, "fotográfus", {"cause_of_death": "tüdőgyulladás"}),
    ("aranka", "Képzeletfy", "Aranka", None, "F", "1912-02-08", VAR, "1999-10-30", VAR, "könyvtáros", {"nickname": "Ari"}),
    ("judit", "Meseszőllősy", "Judit", "Lujza", "F", "1918-12-27", SZOLLOS, "2009-04-01", VAR, "gyermekorvos", {"title": "Dr.", "education": "orvosi egyetem"}),
    ("balint", "Meseszőllősy", "Bálint", None, "M", "1913-02-14", SZOLLOS, "1987-09-12", SZOLLOS, "molnár", {}),
    ("margit", "Szélkötő", "Margit", None, "F", "1920-06-10", KOHELY, "2004-08-25", SZOLLOS, None, {}),
    ("jusztina", "Meseszőllősy", "Jusztina", None, "F", None, SZOLLOS, None, None, "apáca", {}),
    # third generation
    ("geza", "Példaházy", "Géza", None, "M", "1936-02-25", PELDA, "2012-10-17", MINTAS, "vasutas", {}),
    ("zsofia", "Rejtekhelyi", "Zsófia", None, "F", "1940-05-15", MINTAS, None, None, "szakácsnő", {}),
    ("istvan", "Példaházy", "István", None, "M", "1943-08-20", PELDA, "2021-01-30", VAR, "földrajztanár", {"nickname": "Pista", "education": "tanárképző főiskola"}),
    ("katalin", "Példaházy", "Katalin", None, "F", "1947-11-25", PELDA, None, None, "könyvelő", {"nickname": "Kati"}),
    ("tamas", "Útvesztő", "Tamás", None, "M", "1944-12-21", KOHELY, "2019-06-08", PELDA, "buszvezető", {}),
    ("lajos", "Mintavölgyi", "Lajos", None, "M", "1935-08-25", MINTAS, "2001-03-19", MINTAS, "géplakatos", {}),
    ("iren", "Homályossy", "Irén", None, "F", "1939-10-20", MINTAS, None, None, None, {}),
    ("andor", "Képzeletfy", "Andor", None, "M", "1938-11-30", VAR, "2005-07-22", KOHELY, "csillagász", {}),
    ("vera", "Nemlétező", "Vera", None, "F", "1942-04-09", KOHELY, None, None, "rajztanár", {}),
    ("maria", "Képzeletfy", "Mária", "Magdolna", "F", "1947-07-22", VAR, None, None, "zenetanár", {"nickname": "Marika", "education": "zeneakadémia"}),
    ("peter", "Képzeletfy", "Péter", None, "M", "1951-06-29", VAR, None, None, "hídépítő mérnök", {}),
    ("agnes", "Füstölgő", "Ágnes", None, "F", "1955-01-21", VAR, None, None, "fogorvos", {"title": "Dr."}),
    ("hajnalka", "Meseszőllősy", "Hajnalka", None, "F", "1945-03-27", SZOLLOS, None, None, "kertész", {}),
    # fourth generation
    ("zoltan", "Példaházy", "Zoltán", None, "M", "1966-03-08", MINTAS, None, None, "tűzoltó", {}),
    ("beata", "Hegyentúli", "Beáta", None, "F", "1968-12-31", MINTAS, None, None, "óvónő", {}),
    ("krisztina", "Példaházy", "Krisztina", None, "F", "1970-07-24", MINTAS, None, None, "fordító", {}),
    (START, "Példaházy", "Eszter", None, "F", "1975-05-24", VAR, None, None, "levéltáros", {"education": "bölcsészkar"}),
    ("marton", "Üveghegyi", "Márton", None, "M", "1972-11-11", KOHELY, None, None, "hangmérnök", {}),
    ("daniel", "Példaházy", "Dániel", None, "M", "1978-12-26", VAR, None, None, "pék", {"nickname": "Dani"}),
    ("nora", "Kőszáli", "Nóra", None, "F", "1980-01-03", KOHELY, None, None, "állatorvos", {}),
    ("akos", "Példaházy", "Ákos", "Benedek Zsigmond", "M", "1984-10-27", VAR, None, None, "bábszínész", {}),
    ("reka", "Útvesztő", "Réka", None, "F", "1973-03-15", PELDA, None, None, "pilóta", {}),
    ("gergely", "Útvesztő", "Gergely", None, "M", "1976-03-12", PELDA, None, None, "méhész", {}),
    ("attila", "Mintavölgyi", "Attila", None, "M", "1962-10-07", MINTAS, None, None, "gépészmérnök", {}),
    ("tibor", "Képzeletfy", "Tibor", None, "M", "1965-08-11", KOHELY, None, None, "ügyvéd", {"title": "Dr."}),
    ("edit", "Sárkányfű", "Edit", None, "F", "1967-09-16", KOHELY, None, None, "újságíró", {}),
    ("ottokar", "Képzeletfy", "Ottokár", None, "M", "1969-02-02", KOHELY, None, None, None, {"is_private": True}),
    ("lilla", "Képzeletfy", "Lilla", None, "F", "1982-06-11", VAR, None, None, "gyógytornász", {}),
    # fifth generation
    ("sara", "Mintavölgyi", "Sára", None, "F", "1990-12-24", MINTAS, None, None, "grafikus", {}),
    ("mate", "Példaházy", "Máté", None, "M", "1993-09-21", MINTAS, None, None, "programozó", {}),
    ("fruzsina", "Sosemvolti", "Fruzsina", None, "F", "1994-04-25", KOHELY, None, None, "szobrász", {}),
    ("dorka", "Példaházy", "Dorka", None, "F", "1997-01-02", MINTAS, None, None, "biológus", {}),
    ("flora", "Képzeletfy", "Flóra", None, "F", "1994-11-24", VAR, None, None, "rádiós szerkesztő", {}),
    ("zalan", "Útvesztő", "Zalán", None, "M", "2001-11-25", PELDA, None, None, "egyetemista", {}),
    ("luca", "Üveghegyi", "Luca", None, "F", "2003-12-13", VAR, None, None, "egyetemista", {}),
    ("bence", "Üveghegyi", "Bence", None, "M", "2006-03-21", VAR, None, None, None, {}),
    ("hanna", "Példaházy", "Hanna", None, "F", "2010-08-15", VAR, None, None, None, {}),
    ("oliver", "Képzeletfy", "Olivér", None, "M", "2012-07-12", VAR, None, None, None, {}),
    ("titusz", "Példaházy", "Titusz", None, "M", "2013-01-04", VAR, None, None, None, {"is_private": True}),
    # belongs to nobody, but stands in many pictures
    ("jakab", "Szomszédos", "Jakab", None, "M", "1899", PELDA, "1981", PELDA, "fényképész", {}),
]

# father, mother, year and place of the wedding, children, more
FAMILIES = [
    ("ambrus", "borbala", 1899, PELDA, ["piroska", "gabor", "vendel"], {}),
    ("kelemen", "rozalia", 1902, MINTAS, ["kalman", "anna", "sarolta"], {}),
    ("dome", "hermina", 1906, VAR, ["odon", "aranka"], {}),
    ("lorinc", "terezia", None, None, ["balint", "jusztina", "judit"], {}),
    ("menyhert", "piroska", 1924, MINTAS, [], {}),
    ("kalman", "etelka", 1932, MINTAS, ["lajos"], {}),
    ("gabor", "anna", 1933, PELDA, ["geza", "istvan", "katalin"], {}),
    ("odon", "ilona", 1936, VAR, ["andor"], {}),
    ("odon", "judit", 1946, VAR, ["maria", "peter"], {}),
    ("balint", "margit", 1943, SZOLLOS, ["hajnalka"], {}),
    ("geza", "zsofia", 1964, MINTAS, ["zoltan", "krisztina"], {}),
    ("istvan", "maria", 1972, VAR, [START, "daniel", "akos"], {}),
    ("tamas", "katalin", 1971, PELDA, ["reka", "gergely"], {}),
    ("lajos", "iren", 1960, MINTAS, ["attila"], {}),
    ("andor", "vera", 1964, KOHELY, ["tibor", "ottokar"], {}),
    ("peter", "agnes", 1980, VAR, ["lilla"], {}),
    ("zoltan", "beata", 1991, MINTAS, ["mate", "dorka"], {}),
    ("marton", START, 2001, VAR, ["luca", "bence"], {}),
    ("daniel", "nora", 2008, VAR, ["hanna", "titusz"], {}),
    ("tibor", "edit", 1992, VAR, ["flora"], {"divorce_year": 2003, "divorce_place": VAR}),
    ("mate", "fruzsina", 2022, MINTAS, [], {}),
    (None, "reka", None, None, ["zalan"], {}),
    (None, "lilla", None, None, ["oliver"], {}),
    ("attila", None, None, None, ["sara"], {}),
]

# Guessed for the drawings only; in the archive these people have no dates.
DRAWN_AGE = {"terezia": 1874, "jusztina": 1916}

# key, title, date (None: nobody knows), scene, tone, width / height, people, more.
# "?" and a letter is a stranger; the same letter is the same person.
PHOTOS = [
    ("haz1874", "Az öreg ház", "1899", "house:low", "faint", 1.42, [], {}),
    ("ambrus1899", "Ambrus vőlegényként", "1899-10-07", "studio", "faint", 0.68, ["ambrus"], {}),
    ("borbala1899", "Borbála menyasszonyként", "1899-10-07", "studio", "faint", 0.68, ["borbala"], {}),
    ("szuret1903", "Szüret a dombon", "1903-10-04", "garden", "brown", 1.45, ["ambrus", "borbala", "piroska", "?a", "?b", "?c"], {}),
    ("lorinc1905", "Lőrinc a malom előtt", "1905", "garden", "brown", 0.75, ["lorinc"], {"border": True}),
    ("terezia", "Terézia", None, "studio", "faint", 0.70, ["terezia"], {}),
    ("dome1910", "A patikus", "1910-03-12", "studio", "brown", 0.70, ["dome"], {}),
    ("hermina1908", "Hermina hangverseny előtt", "1908-05-02", "studio", "faint", 0.66, ["hermina"], {}),
    ("kelemen1912", "Kelemen", "1912", "studio", "grey", 0.72, ["kelemen"], {"border": True}),
    ("mintavolgyi1912", "A Mintavölgyi család", "1912-06-09", "garden", "brown", 1.38, ["kelemen", "rozalia", "kalman", "anna", "?a"], {}),
    ("templom1913", "Mesefalva a dombról", "1913-08", "land:village", "faint", 1.50, [], {}),
    ("tabor1915", "Tábori kép", "1915-04", "land:storm", "brown", 1.40, ["kelemen", "?d", "?e"], {}),
    ("piroska1924", "Piroska a postán", "1924-05-17", "room", "grey", 0.75, ["piroska"], {}),
    ("menyhert1924", "Menyhért", "1924-05-17", "studio", "grey", 0.70, ["menyhert"], {"border": True}),
    ("gabor1928", "Gábor mesterlevele napján", "1928-09-01", "studio", "hard", 0.72, ["gabor"], {}),
    ("anna1931", "Anna, a tanítónő", "1931-06-20", "studio", "grey", 0.72, ["anna"], {"border": True}),
    ("eskuvo1933", "Gábor és Anna esküvője", "1933-06-10", "garden", "grey", 1.50, ["gabor", "anna", "ambrus", "borbala", "rozalia", "kalman", "etelka", "piroska", "menyhert", "vendel"], {"border": True}),
    ("ilona1935", "Ilona önarcképe", "1935", "studio", "hard", 1.00, ["ilona"], {}),
    ("odon1935", "Ödön", "1935-10-02", "land:tree", "hard", 0.80, ["odon"], {}),
    ("eskuvo1936", "Ödön és Ilona", "1936-04-25", "studio", "grey", 0.80, ["odon", "ilona"], {"border": True}),
    ("to1937", "A tó, Ilona felvétele", "1937-07", "land:lake", "hard", 1.60, [], {}),
    ("vihar1937", "Vihar előtt, Ilona felvétele", "1937-08", "land:storm", "hard", 1.00, [], {}),
    ("kovacsok1938", "A kovácsműhely előtt", "1938-05-01", "garden", "grey", 1.35, ["kalman", "etelka", "lajos", "?f"], {}),
    ("vendel1941", "Vendel az erdőn", "1941-09", "garden", "grey", 0.75, ["vendel"], {"border": True}),
    ("malom1942", "A malom", "1942", "house:tall", "grey", 0.78, [], {"border": True}),
    ("judit1944", "Judit a diplomával", "1944-06-28", "studio", "hard", 0.74, ["judit"], {}),
    ("eskuvo1946", "Ödön és Judit esküvője", "1946-09-14", "garden", "grey", 1.45, ["odon", "judit", "dome", "hermina", "aranka", "balint", "margit", "andor", "hajnalka"], {"border": True}),
    ("aranka1950", "Aranka a könyvtárban", "1950-11", "room", "grey", 1.00, ["aranka"], {}),
    ("istvan1950", "Pista hétévesen", "1950-05-28", "garden", "hard", 0.75, ["istvan"], {"border": True}),
    ("testverek1953", "Mária és Péter", "1953-08-20", "garden", "grey", 1.30, ["maria", "peter"], {"border": True}),
    ("rozalia1955", "Rozi néni", "1955-03", "room", "grey", 0.75, ["rozalia"], {}),
    ("udvar1956", "Az udvaron", "1956-08-05", "garden", "grey", 1.50, ["gabor", "anna", "geza", "istvan", "katalin", "piroska", "menyhert", "jakab"], {"border": True}),
    ("jakab1958", "Jakab a gépével", "1958", "studio", "hard", 0.75, ["jakab"], {}),
    ("tel1958", "Tél az öreg háznál", "1958-01", "house:winter", "grey", 1.45, [], {"border": True}),
    ("gabor1961", "Gábor a műhelyben", "1961-02-11", "room", "hard", 1.00, ["gabor"], {}),
    ("andor1962", "Andor", "1962", "studio", "grey", 0.75, ["andor"], {}),
    ("hermina1964", "Hermina nyolcvanegy évesen", "1964-01-17", "room", "grey", 1.30, ["hermina"], {}),
    ("eskuvo1964", "Géza és Zsófia", "1964-06-20", "garden", "grey", 1.42, ["geza", "zsofia", "gabor", "anna", "istvan", "katalin", "?g", "?h"], {}),
    ("istvan1968", "István", "1968-09-01", "garden", "faded", 0.75, ["istvan"], {}),
    ("maria1970", "Mária", "1970-05", "garden", "faded", 1.00, ["maria"], {}),
    ("eskuvo1972", "István és Mária esküvője", "1972-07-08", "garden", "faded", 1.50, ["istvan", "maria", "gabor", "anna", "odon", "judit", "geza", "katalin", "peter", "tamas"], {}),
    ("to1974", "Nyaralás a tónál", "1974-07-19", "land:lake", "faded", 1.45, ["istvan", "maria", "peter"], {}),
    ("eszter1976", "Eszter első születésnapja", "1976-05-24", "room", "faded", 1.00, ["maria", "eszter", "anna"], {}),
    ("eszter1979", "Eszter az udvaron", "1979-06-03", "garden", "faded", 1.00, ["eszter"], {}),
    ("karacsony1981", "Karácsony", "1981-12-24", "room", "faded", 1.45, ["istvan", "maria", "eszter", "daniel", "gabor", "anna"], {}),
    ("daniel1983", "Dani", "1983-08", "garden", "faded", 0.75, ["daniel"], {}),
    ("unokak1984", "Az unokák", "1984-08-20", "garden", "faded", 1.42, ["zoltan", "krisztina", "reka", "gergely", "eszter", "daniel"], {}),
    ("anna1985", "Annuska nagymama", "1985-07-26", "room", "faded", 0.75, ["anna"], {}),
    ("ottokar1988", "Ottokár", "1988-04", "garden", "faded", 0.75, ["ottokar"], {"is_private": True}),
    ("aratas1986", "Mesefalvi tábla", "1986-07", "land:field", "faded", 1.55, [], {}),
    ("aranylakodalom1986", "Etelka és a család", "1986-10-05", "room", "faded", 1.42, ["etelka", "lajos", "iren", "attila"], {}),
    ("reka1990", "Réka a repülőtéren", "1990-09", "land:tree", "print", 0.80, ["reka"], {}),
    ("eskuvo1991", "Zoltán és Beáta", "1991-05-18", "garden", "print", 1.50, ["zoltan", "beata", "geza", "zsofia", "krisztina", "anna", "?i"], {}),
    ("eszter1993", "Érettségi", "1993-06-25", "garden", "print", 0.72, ["eszter"], {}),
    ("szolo1994", "A szőlő ősszel", "1994-10", "land:vineyard", "print", 1.55, [], {}),
    ("judit1999", "Judit nyolcvanévesen", "1999-01-03", "room", "print", 1.00, ["judit"], {}),
    ("harom1999", "Három nemzedék", "1999-08-15", "garden", "print", 1.40, ["judit", "maria", "eszter"], {}),
    ("eskuvo2001", "Eszter és Márton esküvője", "2001-09-08", "garden", "print", 1.50, ["eszter", "marton", "istvan", "maria", "judit", "daniel", "akos", "peter", "agnes", "lilla", "katalin"], {}),
    ("marton2004", "Márton", "2004-05-08", "studio", "digital", 0.80, ["marton"], {}),
    ("luca2005", "Luca és Eszter", "2005-06-12", "garden", "digital", 1.33, ["eszter", "luca"], {}),
    ("luca2008", "Luca iskolába megy", "2008-04-19", "garden", "digital", 0.75, ["luca"], {}),
    ("eskuvo2008", "Dániel és Nóra", "2008-08-30", "garden", "digital", 1.50, ["daniel", "nora", "eszter", "marton", "akos", "?j"], {}),
    ("akos2010", "Ákos előadás után", "2010-11-20", "studio", "digital", 1.00, ["akos"], {}),
    ("haz2011", "A felújított ház", "2011-05-14", "house:low", "digital", 1.60, [], {}),
    ("flora2012", "Flóra", "2012-07-07", "land:evening", "digital", 1.50, ["flora"], {}),
    ("este2013", "Este Mesefalván", "2013-10-05", "land:evening", "digital", 2.30, [], {}),
    ("bence2015", "Bence", "2015-03-21", "garden", "digital", 0.75, ["bence"], {}),
    ("mate2016", "Máté", "2016-09-21", "studio", "digital", 0.80, ["mate"], {}),
    ("katalin2017", "Kati hetvenévesen", "2017-11-25", "room", "digital", 1.40, ["katalin", "tamas", "reka", "gergely", "zalan"], {}),
    ("eszter2018", "Eszter a levéltárban", "2018-10-14", "room", "digital", 1.50, ["eszter"], {}),
    ("istvan2018", "István a kertben", "2018-08-20", "garden", "digital", 0.75, ["istvan"], {}),
    ("hanna2019", "Hanna", "2019-08-15", "garden", "digital", 1.00, ["hanna"], {}),
    ("titusz2020", "Titusz", "2020-06-06", "garden", "digital", 0.75, ["titusz"], {"is_private": True}),
    ("testverek2020", "Testvérek a tónál", "2020-07-18", "land:lake", "digital", 1.60, ["hanna", "titusz"], {}),
    ("to2020", "Reggel a tónál", "2020-07-19", "land:lake", "digital", 1.78, [], {}),
    ("luca2021", "Luca tizennyolc éves", "2021-12-13", "studio", "digital", 0.80, ["luca"], {}),
    ("ho2021", "Hó Mesefalván", "2021-01-16", "land:snow", "digital", 1.50, [], {}),
    ("eskuvo2022", "Máté és Fruzsina", "2022-06-18", "garden", "digital", 1.50, ["mate", "fruzsina", "zoltan", "beata", "zsofia", "dorka", "krisztina", "?k"], {}),
    ("sara2023", "Sára a műteremben", "2023-02-25", "room", "digital", 1.00, ["sara"], {}),
    ("maria2023", "Mária", "2023-07-22", "garden", "digital", 0.75, ["maria"], {}),
    ("ejjel2023", "Csillagnézés", "2023-08-12", "land:night", "digital", 1.60, [], {}),
    ("oliver2024", "Olivér és Lilla", "2024-05-05", "garden", "digital", 1.33, ["lilla", "oliver"], {}),
    ("talalkozo2024", "Családi találkozó", "2024-08-17", "garden", "digital", 1.50, ["maria", "katalin", "peter", "agnes", "eszter", "marton", "daniel", "nora", "luca", "bence", "hanna", "reka", "gergely"], {}),
    ("asztal2024", "A nagy asztalnál", "2024-08-17", "room", "digital", 1.50, ["zoltan", "beata", "dorka", "mate", "fruzsina", "sara", "attila", "zalan"], {}),
    ("domb2024", "A domb tetejéről", "2024-08-18", "land:village", "digital", 2.10, [], {}),
    ("ismeretlen1", "Ismeretlen férfi", None, "studio", "brown", 0.70, ["?d"], {}),
    ("ismeretlen2", "Ismeretlen asszony", None, "studio", "faint", 0.66, ["?b"], {}),
    ("lap1917", "Tábori levelezőlap", "1916-05", "paper:postcard", None, None, [], {}),
    ("level1932", "Gábor levele", "1932-12", "paper:letter", None, None, [], {}),
    ("terv1874", "A ház rajza", None, "paper:plan", None, None, [], {}),
    ("ujsag1928", "Újságcikk a mesterekről", "1928-09", "paper:clipping", None, None, [], {}),
]

# Faces nobody has got round to naming, though the person is in the archive.
UNNAMED = {("szuret1903", "piroska"), ("kovacsok1938", "lajos"), ("eskuvo1946", "hajnalka"), ("udvar1956", "jakab"),
           ("eskuvo2008", "akos"), ("asztal2024", "zalan"), ("eskuvo2001", "katalin")}

FORM = ["Név:", "Született:", "Atyja:", "Anyja:", "Keresztszülők:", "Kelt:"]
COLUMNS = ["Név", "Szülők", "Lakóhely", "Tanúk", "Megjegyzés"]

# key, type, title, date, people, scans [(kind, heading, lines), …], description, more
SCANS = [
    ("anyakonyv", "baptism", "Mesefalvi keresztelési anyakönyv, 1871–1880", "1871", ["ambrus", "borbala"], [("register", "Keresztelési anyakönyv", COLUMNS)] * 3, "Három lap a mesefalvi anyakönyvből. Az elsőn {ambrus}, a harmadikon {borbala} bejegyzése [1].", {}),
    ("hazassag1899", "marriage_cert", "Ambrus és Borbála házasságlevele", "1899-10-07", ["ambrus", "borbala"], [("certificate", "Házasságlevél", ["Vőlegény:", "Menyasszony:", "Tanúk:", "Lelkész:", "Kelt:"])], "Az egyik tanú neve olvashatatlan.", {}),
    ("hazterv", "land_record", "A mesefalvi ház alaprajza", "1874", ["ambrus"], [("plan", "Ház Mesefalván", ["konyha", "tisztaszoba", "kamra", "tornác", "szoba"])], "Az eredeti rajz másolata, a tornác később épült hozzá.", {}),
    ("mesterlevel", "other", "Gábor mesterlevele", "1928-09-01", ["gabor"], [("certificate", "Mesterlevél", ["Név:", "Szakma:", "Mestere:", "Remek:", "Kelt:"])], "{gabor} asztalosmester lett.", {}),
    ("katonakonyv", "military", "Kelemen katonakönyve", "1914-08", ["kelemen"], [("booklet", "Igazolványi könyv", ["Név:", "Rang:", "Ezred:", "Született:", "Foglalkozás:"])] * 2, "A második oldalon az utolsó bejegyzés 1916 júniusából való.", {}),
    ("taborilap", "letter", "Kelemen utolsó tábori lapja", "1916-06-30", ["kelemen", "rozalia"], [("postcard", "Tábori postai levelezőlap", [])], "{rozalia} egész életében a varrógép fiókjában őrizte.", {}),
    ("halotti1916", "death_cert", "Értesítés Kelemen haláláról", "1916-09-02", ["kelemen"], [("certificate", "Halotti értesítő", ["Név:", "Rang:", "Elesett:", "Hely:", "Kelt:"])], None, {}),
    ("keresztlevel1911", "birth_cert", "Anna születési anyakönyvi kivonata", "1911-07-26", ["anna"], [("certificate", "Születési anyakönyvi kivonat", FORM)], None, {}),
    ("level1932d", "letter", "Gábor levele Annának", "1932-12-18", ["gabor", "anna"], [("letter", "", [])] * 2, "{gabor} ebben a levélben kéri meg {anna} kezét.", {}),
    ("hazassag1933", "marriage_cert", "Gábor és Anna házassági anyakönyvi kivonata", "1933-06-10", ["gabor", "anna"], [("certificate", "Házassági anyakönyvi kivonat", ["Vőlegény:", "Menyasszony:", "Tanúk:", "Hely:", "Kelt:"])], None, {}),
    ("diploma1944", "other", "Judit orvosi diplomája", "1944-06-28", ["judit"], [("certificate", "Orvosdoktori oklevél", ["Név:", "Született:", "Egyetem:", "Kelt:"])], None, {}),
    ("cikk1928", "other", "Új mesterek Mesefalván", "1928-09-09", ["gabor"], [("clipping", "Új mesterek", ["Vasárnap délután a mesefalvi olvasókörben ünnepélyes keretek között adták át a mesterleveleket. A bizottság külön dicsérte a szépen faragott ládát, amelyet az egész falu megcsodált. Este zene szólt, és a táncmulatság hajnalig tartott."])], None, {}),
    ("terkep", "land_record", "Ödön első térképlapja", "1931", ["odon"], [("plan", "Képzeltvár és környéke", ["vár", "piac", "malom", "iskola", "patika"])], "Vizsgamunka.", {}),
    ("utlevel", "passport", "Aranka útlevele", "1938-03-02", ["aranka"], [("booklet", "Útlevél", ["Név:", "Foglalkozás:", "Született:", "Lakhely:", "Érvényes:"])], None, {}),
    ("vegrendelet", "will", "Lőrinc végrendelete", "1937-11-15", ["lorinc", "balint", "judit"], [("letter", "", [])] * 2, "A malmot {balint} örökölte, {judit} taníttatására külön összeget hagyott.", {}),
    ("temetes1983", "burial_record", "Gábor temetési bejegyzése", "1983-11-14", ["gabor"], [("register", "Temetési anyakönyv", COLUMNS)], None, {}),
    ("lap1974", "letter", "Képeslap a tóról", "1974-07-20", ["istvan", "maria", "anna"], [("postcard", "Üdvözlet a tóról", [])], None, {}),
    ("bizonyitvany", "other", "Pista bizonyítványa", "1954-06-15", ["istvan"], [("booklet", "Értesítő könyvecske", ["Név:", "Osztály:", "Tanító:", "Magaviselet:", "Kelt:"])], "Földrajzból kitűnő, énekből nem annyira.", {}),
    ("ottokarlap", "letter", "Ottokár levele", "1990-05-05", ["ottokar"], [("letter", "", [])], "Ottokár írta, csak a családnak.", {"is_private": True}),
]

TEXTS = [
    ("kronika", "other", "A mesefalvi ház krónikája", "2019", ["ambrus", "gabor", "istvan", "eszter"], """# A mesefalvi ház krónikája

A házat 1874-ben kezdték építeni, amikor {ambrus} hároméves volt. Vályogból készült, zsindellyel fedték, és csak két szobája volt [1].

## Az asztalosműhely

{gabor} 1934-ben a régi istállóból műhelyt csinált. A gyalupad ma is ott áll, az ajtófélfán pedig látszanak a gyerekek magasságát jelző rovátkák.

## Ami megmaradt

- a tornác három oszlopa,
- a konyhai kredenc, amelyet {gabor} nászajándéknak készített {anna} számára,
- a diófa az udvaron.

A felújítás 2011-ben fejeződött be [2]. A terveket {istvan} rajzolta.
""", "A ház története, ahogy a család emlékszik rá.", {"cites": ["foldkonyv", "interju"], "photos": ["haz1874", "tel1958", "haz2011"]}),
    ("receptek", "other", "Zsófia receptjei", "1988", ["zsofia"], """# Zsófia receptjei

## Szilvás gombóc

Egy kiló krumpli, egy tojás, két marék liszt. *A tésztát nem szabad sokáig gyúrni.*

## Ünnepi leves

Vasárnap reggel hatkor kell feltenni, és délig rá se nézni. {geza} szerint csak így jó.
""", None, {}),
    ("interju2008", "other", "Beszélgetés Judit nagymamával", "2008-03-15", ["judit", "eszter"], """# Beszélgetés Judit nagymamával

**{eszter}:** Hogyan ismerted meg nagyapát?

**{judit}:** Egy térképet hozott a rendelőbe, és azt mondta, eltévedt. Térképész volt! Ezen még ötven év múlva is nevettünk.

**{eszter}:** És az esküvő?

**{judit}:** Az 1946-os ősz volt, alig volt mit enni. {aranka} hozott egy kosár almát, abból lett a torta [1].
""", "Hangfelvétel leirata.", {"cites": ["interju"]}),
    ("naplo1916", "other", "Rozália naplójából", "1916", ["rozalia", "kelemen"], """# Rozália naplójából

*Szeptember 4.* Megjött a levél. {kalman} nem sírt, csak kiment a műhelybe, és begyújtott a kohóba, ahogy az apja szokta.

*Szeptember 11.* Varrni kell, a gyerekeknek enni kell. {anna} ma leírta a nevét először.
""", "Átirat, az eredeti füzet elveszett.", {}),
    ("csaladfa", "other", "Kutatási jegyzet: a Sehonnai ág", "2022-02", ["terezia"], """# A Sehonnai ág

{terezia} születéséről nincs adat. A meseszőllősi anyakönyv 1870 és 1878 között hiányzik [1].

1. Megnézni a szomszéd falu könyveit.
2. Megkérdezni {hajnalka} nénit a régi imakönyvről.
3. A temetőben megkeresni a sírkövet.
""", "Nyitott kérdések.", {"cites": ["anyakonyv2"]}),
    ("beszed2001", "other", "István köszöntője az esküvőn", "2001-09-08", ["istvan", "eszter", "marton"], """# Köszöntő

Kedves {eszter}, kedves {marton}! Földrajztanárként csak egyet tudok mondani: a legszebb utak azok, amelyek nincsenek rajta a térképen.
""", None, {"photos": ["eskuvo2001"]}),
    ("vasut", "other", "Menyhért és az utolsó vonat", None, ["menyhert", "piroska"], """# Az utolsó vonat

{menyhert} harminc évig volt állomásfőnök. Azt mesélik, egyszer negyed órát késett a vonat, mert {piroska} elfelejtette odaadni az uzsonnáját.
""", None, {}),
    ("csillag", "other", "Andor távcsöve", "1979", ["andor", "vera"], """# Andor távcsöve

{andor} maga csiszolta a tükrét, két télen át. {vera} rajzolta le vele a Hold hegyeit.
""", None, {}),
    ("malomtortenet", "other", "A meseszőllősi malom", "1987", ["lorinc", "balint", "margit"], """# A malom

{lorinc} 1895 körül vette át a malmot, utána {balint} vitte tovább. Az utolsó zsákot 1968-ban őrölték.
""", None, {"photos": ["malom1942"]}),
    ("talalkozo", "other", "A találkozó programja", "2024-08-17", ["eszter", "daniel", "maria"], """# Családi találkozó, Mesefalva

| Idő | Program |
|---|---|
| 10:00 | Érkezés, kávé a tornácon |
| 12:00 | Ebéd, {daniel} kenyerével |
| 15:00 | Régi képek: **ki kicsoda?** |
| 19:00 | {maria} zongorázik |
""", None, {"photos": ["talalkozo2024", "asztal2024"]}),
    ("tituszrajz", "other", "Titusz meséje", "2021", ["titusz"], "# Titusz meséje\n\nEgyszer volt egy sárkány, aki Titusz barátja lett.\n", None, {"is_private": True}),
]

# key, title, date, place, people (first: the main one), photos, description, more
EVENTS = [
    ("haz", "Felépül a mesefalvi ház", "1874", PELDA, ["ambrus"], ["haz1874"], "A ház, amelyben öt nemzedék élt [1].", {"cites": ["foldkonyv"]}),
    ("patika", "Megnyílik a patika", "1905-05-01", VAR, ["dome", "hermina"], ["dome1910"], "{dome} az Arany Sárkányhoz címzett patikát vette át.", {}),
    ("szuret", "A nagy szüret", "1903-10-04", PELDA, ["ambrus", "borbala", "piroska"], ["szuret1903"], "Olyan termés volt, hogy a szomszéd faluból kértek hordót.", {}),
    ("bevonul", "Kelemen bevonul", "1914-08", MINTAS, ["kelemen", "rozalia"], ["tabor1915", "kelemen1912"], "{kelemen} mögött itt maradt {rozalia} három gyerekkel.", {}),
    ("mester", "Gábor mestervizsgája", "1928-09-01", PELDA, ["gabor"], ["gabor1928", "ujsag1928"], "Vizsgamunkája egy faragott láda volt.", {}),
    ("eskuvo33", "Lakodalom Mesefalván", "1933-06-10", PELDA, ["gabor", "anna", "ambrus", "borbala", "rozalia", "vendel", "jakab"], ["eskuvo1933"], "Három napig tartott. A képet {jakab} készítette, aki azóta minden családi ünnepen ott volt [1].", {"cites": ["interju"]}),
    ("kiallitas", "Ilona kiállítása", "1937-11-20", VAR, ["ilona", "odon"], ["to1937", "vihar1937", "ilona1935"], "Tizenkét kép a tóról.", {}),
    ("eltunt", "Az utolsó hír Vendelről", "1943-01", None, ["vendel", "ambrus"], ["vendel1941"], None, {}),
    ("diploma", "Judit orvos lesz", "1944-06-28", VAR, ["judit"], ["judit1944"], None, {}),
    ("ujrakezdes", "Új élet Képzeltváron", "1946-09-14", VAR, ["odon", "judit", "andor", "aranka"], ["eskuvo1946"], "{judit} hozta rendbe az elhanyagolt házat, és {andor} is hamar megszerette.", {}),
    ("malomvege", "Leáll a malom", "1968-10-31", SZOLLOS, ["balint", "margit", "hajnalka"], ["malom1942"], None, {}),
    ("egyetem", "István tanítani kezd", "1968-09-01", VAR, ["istvan"], ["istvan1968"], None, {}),
    ("nyar74", "Két hét a tónál", "1974-07-15", "Tópart, Rege vármegye, Magyarország", ["istvan", "maria", "peter"], ["to1974"], "Végig esett, mégis ezt a nyarat emlegették legtöbbet.", {}),
    ("tavcso", "Elkészül a távcső", "1979-03", KOHELY, ["andor", "vera", "tibor"], ["andor1962"], None, {}),
    ("karacsony", "Az utolsó nagy karácsony", "1981-12-24", PELDA, ["gabor", "anna", "istvan", "maria", "eszter", "daniel"], ["karacsony1981"], "Mindenki elfért a {gabor} készítette asztalnál.", {}),
    ("unokanyar", "Unokák nyara", "1984-08", PELDA, ["anna", "zoltan", "krisztina", "reka", "gergely", "eszter", "daniel"], ["unokak1984", "daniel1983"], None, {}),
    ("repules", "Réka először vezet repülőt", "1990-09-02", None, ["reka"], ["reka1990"], None, {}),
    ("erettsegi", "Eszter érettségije", "1993-06-25", VAR, ["eszter"], ["eszter1993"], None, {}),
    ("szuletesnap", "Judit nyolcvanadik születésnapja", "1999-01-03", VAR, ["judit", "maria", "peter", "eszter"], ["judit1999", "harom1999"], None, {}),
    ("lakodalom", "Eszter és Márton napja", "2001-09-08", VAR, ["eszter", "marton", "istvan", "maria", "akos"], ["eskuvo2001"], "{istvan} köszöntőjét külön is megőriztük.", {}),
    ("felujitas", "Kész a ház felújítása", "2011-05-14", PELDA, ["istvan", "daniel", "eszter"], ["haz2011", "este2013"], None, {}),
    ("titkos", "Titusz műtétje", "2019-02", VAR, ["titusz", "daniel", "nora"], [], "Titusz jól van.", {"is_private": True}),
    ("levaltar", "Előkerül a tábori lap", "2018-10-14", MINTAS, ["eszter", "kelemen"], ["eszter2018", "lap1917"], "{eszter} egy varrógép fiókjában találta meg {kelemen} utolsó üzenetét.", {}),
    ("lakodalom22", "Máté és Fruzsina esküvője", "2022-06-18", MINTAS, ["mate", "fruzsina", "zoltan", "beata", "dorka"], ["eskuvo2022"], None, {}),
    ("talalkozo", "Családi találkozó", "2024-08-17", PELDA, ["eszter", "maria", "katalin", "daniel", "hanna", "luca", "bence", "peter", "reka", "zoltan"], ["talalkozo2024", "asztal2024", "domb2024"], "Negyvenhárman jöttek el. A legidősebb vendég {zsofia} volt.", {}),
]

# key, title, type, author, year, location, more
SOURCES = [
    ("anyakonyv1", "Mesefalvi református anyakönyv", "register", None, 1871, "Példa Vármegyei Levéltár", {"document": "anyakonyv"}),
    ("anyakonyv2", "Meseszőllősi anyakönyvek", "register", None, 1879, "Monda Vármegyei Levéltár", {"description": "Az 1870 és 1878 közötti kötet hiányzik."}),
    ("anyakonyv3", "Nagymintási anyakönyvi kivonatok", "register", None, 1911, "Nagymintás, városháza", {}),
    ("foldkonyv", "Mesefalva telekkönyve", "other", None, 1874, "Példa Vármegyei Levéltár", {"document": "hazterv"}),
    ("interju", "Beszélgetés Judit nagymamával", "audio", "Példaházy Eszter", 2008, None, {"document": "interju2008"}),
    ("monografia", "Képzeltvár patikái", "book", "Álmos Aladár", 1962, "Képzeltvár", {"publisher": "Rege Kiadó"}),
    ("nepszamlalas", "Népszámlálási összeíró ívek", "census", None, 1910, "Rege Vármegyei Levéltár", {}),
    ("katonai", "Kelemen katonakönyve", "other", None, 1914, None, {"document": "katonakonyv"}),
    ("szajhagyomany", "Zsófia elbeszélése", "oral", "Rejtekhelyi Zsófia", 2016, None, {}),
    ("honlap", "Tűzkőhelyi helytörténeti gyűjtemény", "website", None, 2020, None, {"url": "https://example.org/tuzkohely"}),
]

CITATIONS = [
    ("anyakonyv1", ["ambrus", "borbala", "piroska", "gabor", "vendel", "geza", "istvan", "katalin"], "birth", "{n}. lap"),
    ("anyakonyv1", ["ambrus", "gabor"], "death", "{n}. bejegyzés"),
    ("anyakonyv2", ["lorinc", "balint", "judit"], "birth", "{n}. lap"),
    ("anyakonyv3", ["kelemen", "kalman", "anna", "sarolta", "lajos"], "birth", "{n}. szám"),
    ("anyakonyv3", ["anna"], "christening", "{n}. szám"),
    ("nepszamlalas", ["dome", "hermina", "odon"], "occupation", "{n}. ív"),
    ("monografia", ["dome"], "occupation", "{n}. oldal"),
    ("katonai", ["kelemen"], "death", "utolsó lap"),
    ("szajhagyomany", ["menyhert", "piroska", "geza"], "general", None),
    ("honlap", ["etelka", "margit"], "birth", None),
]

# person, title, text, sources of [1], [2]…, more
NOTES = [
    ("ambrus", "A vincellér", "{ambrus} minden tőkét név szerint ismert. A szőlőt az apjától örökölte, és egész életében büszke volt rá [1].\n\nA présház ajtaján ma is látszik a monogramja.", ["foldkonyv"], {}),
    ("borbala", "Kendők", "Hét kendője volt, a hét minden napjára egy. {piroska} a vasárnapit örökölte.", [], {}),
    ("kelemen", "A front", "Az utolsó lapja 1916. június 30-án kelt [1]. Azt írta, hogy patkolni itt is kell, csak a lovak félnek jobban.", ["katonai"], {}),
    ("gabor", "Az asztalos", "**Remekmű:** egy faragott láda, ma {eszter} lakásában.\n\nA fát mindig maga választotta ki [1]. {istvan} szerint elég volt megkopogtatnia, és tudta, milyen szék lesz belőle.", ["szajhagyomany"], {}),
    ("gabor", "Mondásai", "- „Kétszer mérj, egyszer vágj.”\n- „A sietség a gyalupad ellensége.”", [], {}),
    ("anna", "Harminchét év az iskolában", "{anna} 1931-ben kezdett tanítani. Tanítványa volt a fél falu, köztük a saját fia, {istvan} is, akinek magáznia kellett őt az órán.", [], {}),
    ("odon", "Két házasság", "Első felesége, {ilona} 1941-ben halt meg. 1946-ban vette el {judit} doktornőt [1]. {andor} mindkét anyjáról szeretettel beszélt.", ["interju"], {}),
    ("ilona", "Az üveglemezek", "Hetven üveglemeze maradt fenn, a legtöbb a tóról készült. A dobozt {vera} őrizte meg.", [], {}),
    ("judit", "A rendelő", "Negyven évig gyógyította a város gyerekeit [1]. A várótermében mindig volt kirakós.", ["interju"], {}),
    ("terezia", "Amit nem tudunk", "Sem a születése, sem a halála nincs meg. {hajnalka} emlékei szerint messziről jött, és szépen énekelt [1].", ["anyakonyv2"], {}),
    ("istvan", "Séták", "Minden vasárnap más útvonalon ment haza a templomtól. {eszter} és {daniel} még ma is ismeri mindet.", [], {}),
    ("maria", "A zongora", "A hangszer {hermina} zongorája volt, három költözést élt túl.", [], {}),
    (START, "Kutatás", "A családfát 2008-ban kezdtem. A legnagyobb segítség {judit} volt, a legnagyobb rejtély {terezia}.", [], {}),
    ("daniel", "A pékség", "Hajnali háromkor kel. A kovászt {zsofia} receptje szerint neveli. A legszigorúbb kóstolója {titusz}.", [], {}),
    ("jakab", "A fényképész", "A falu fényképésze volt. Nem rokon, de félig a családhoz tartozott.", [], {}),
    ("ottokar", "Kérés", "Ottokár kérte, hogy ne szerepeljen sehol.", [], {}),
    ("titusz", "Kérés", "Titusz még kisgyerek, a szülei nem szeretnék megosztani.", [], {}),
    ("andor", "Családi ügy", "Erről Ottokár kérésére nem beszélünk.", [], {"is_private": True}),
]


# ── making it ─────────────────────────────────────────────────────────────────

def _slug(text):
    plain = unicodedata.normalize("NFD", text).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", plain).strip("-")


def _ascii_dates(text):
    """("1912-06" → 1912, datetime) with the missing parts filled in."""
    if not text:
        return None, None
    y, m, day = (*map(int, text.split("-")), 1, 1)[:3]
    return y, datetime(y, m, day, 12)


def _born(key):
    birth = next(p[5] for p in PEOPLE if p[0] == key)
    return int(birth[:4]) if birth else DRAWN_AGE[key]


def _photo_jobs():
    """Every picture of the library as arguments for the drawing: [(key, file name, sitters, call)]."""
    sex = {p[0]: p[4] for p in PEOPLE}
    jobs = []
    for number, (key, title, date, scene, tone, ratio, people, more) in enumerate(PHOTOS, 1):
        year, taken = _ascii_dates(date)
        if date and year >= 2004:
            name = f"telefon/IMG_{date.replace('-', '')}_{number:04}.jpg"
        else:
            name = f"szkennelt/{date[:4] if date else 'evszam-nelkul'}_{_slug(title)}.jpg"
        stamp = taken.strftime("%Y:%m:%d %H:%M:%S") if taken else None
        if scene.startswith("paper:"):
            kind = scene.partition(":")[2]
            jobs.append((key, name, [], ("paper", kind, title, ["konyha", "tisztaszoba", "kamra", "tornác", "szoba"]
                         if kind == "plan" else ["A mesterek vasárnap délután vették át oklevelüket az olvasókörben."])))
            continue
        shown, drawn = [], year or 1906
        for who in people:
            if who[0] == "?":
                r = random.Random(pics.seed_of(who))
                shown.append((who, r.choice("MF"), r.randrange(24, 60)))
            else:
                shown.append((who, sex[who], drawn - _born(who)))
        jobs.append((key, name, people, ("picture", scene, drawn, tone, ratio, shown, more.get("border", False), stamp)))
    return jobs


def _draw(path: Path, call: tuple, edge: int) -> dict:
    kind, *args = call
    if kind == "paper":
        made = pics.paper(path, *args, edge=edge) | {"boxes": []}
    else:
        scene, year, tone, ratio, shown, border, stamp = args
        sitters = pics.rows(shown, ratio, path.name)
        if len(sitters) == 1:
            r = random.Random(pics.seed_of(path.name))
            s = sitters[0]
            s.r, s.y = (0.16, 0.42) if ratio < 1 else (0.20, 0.45)
            s.x = 0.5 if ratio < 1.2 else r.choice([0.36, 0.62])
            s.turn = r.uniform(-0.8, 0.8)
        made = pics.picture(path, scene, year, tone, ratio, sitters, border, edge, stamp)
        # `rows` seats people in another order than they were named in.
        made["boxes"] = [b for _, b in sorted(zip([[p[0] for p in shown].index(s.name) for s in sitters], made["boxes"]))]
    os.utime(path, (MTIME, MTIME))
    return made | {"sha": hashlib.sha256(path.read_bytes()).hexdigest()}


def _embedding(who: str, face: str) -> bytes:
    """Near the others of the same person, so that suggestions and clusters make sense."""
    base = np.random.default_rng(pics.seed_of(who)).normal(size=512)
    own = np.random.default_rng(pics.seed_of(face)).normal(size=512)
    v = base / np.linalg.norm(base) + 0.55 * own / np.linalg.norm(own)
    return (v / np.linalg.norm(v)).astype("<f4").tobytes()


def _clear(project: Path):
    """Remove an earlier sample, and nothing that is not one."""
    if not project.exists():
        return
    info = project / "project.json"
    if not info.is_file() or json.loads(info.read_text(encoding="utf-8")).get("sample") is not True:
        raise SystemExit(f"not a sample made by this script, left alone: {project}")
    shutil.rmtree(project)


def build(app_dir: Path, edge: int = 1400) -> Path:
    """Make the project under `app_dir`/projects and return its folder."""
    app_dir = Path(app_dir).resolve()
    if app_dir == ROOT:
        raise SystemExit("the app folder of the sample must not be the repository")
    project = app_dir / "projects" / PROJECT_ID
    _clear(project)
    images, docs = project / "images", project / "documents"
    images.mkdir(parents=True)
    docs.mkdir()
    (project / "project.json").write_text(json.dumps(
        # The tree opens on the starting person; ids follow the order of PEOPLE.
        {"id": PROJECT_ID, "name": TITLE, "created": WRITTEN, "sample": True,
         "default_proband_id": [p[0] for p in PEOPLE].index(START) + 1}, ensure_ascii=False), encoding="utf-8")

    photo_jobs = _photo_jobs()
    scan_jobs = [(f"{key}-{n}.jpg", ("paper", kind, heading, lines))
                 for key, _, _, _, _, pages, _, _ in SCANS for n, (kind, heading, lines) in enumerate(pages, 1)]
    with ProcessPoolExecutor(max(1, min(6, (os.cpu_count() or 2) - 1))) as pool:
        photos = [pool.submit(_draw, images / name, call, edge) for _, name, _, call in photo_jobs]
        scans = [pool.submit(_draw, docs / name, call, edge) for name, call in scan_jobs]
        made = {job[0]: f.result() for job, f in zip(photo_jobs, photos)}
        for f in scans:
            f.result()

    engine = create_engine(f"sqlite:///{project / 'photo_organizer.db'}")
    d.configure_engine(engine)
    d.init_db_schema(engine)
    try:
        with Session(engine) as s:
            _fill(s, project, photo_jobs, made)
            s.commit()
        d.init_db_schema(engine)        # derives what is derived at startup
    finally:
        engine.dispose()
    return project


def _fill(s: Session, project: Path, photo_jobs, made) -> None:
    count: dict[str, int] = {}

    def add(row):
        """Rows get the ids 1, 2, 3… of their table, and a stable id that follows from it."""
        table = row.__tablename__
        if "id" in row.__table__.columns:
            count[table] = row.id = count.get(table, 0) + 1
        if "stable_id" in row.__table__.columns:
            row.stable_id = str(uuid.uuid5(NAMESPACE, f"{table}:{row.id}"))
        for column in ("created_at", "updated_at"):
            if column in row.__table__.columns:
                setattr(row, column, WRITTEN)
        s.add(row)
        s.flush()
        return row.id if "id" in row.__table__.columns else None

    person, name = {}, {}
    for key, last, first, middle, sex, birth, birth_place, death, death_place, work, more in PEOPLE:
        more = dict(more)
        for fact in ("christening", "burial"):
            if f"{fact}_date" in more:
                more[f"{fact}_year"] = int(more[f"{fact}_date"][:4])
        name[key] = " ".join(p for p in (more.get("title"), last, first, middle) if p)
        person[key] = add(d.Person(
            name=name[key], last_name=last, first_name=first, middle_name=middle, sex=sex,
            birth_date=birth, birth_year=birth and int(birth[:4]), birth_place=birth_place,
            death_date=death, death_year=death and int(death[:4]), death_place=death_place, occupation=work, **more))

    def text(body):
        """{key} in a text becomes a mention of that person."""
        return body and re.sub(r"\{(\w+)\}", lambda m: f"@[{name[m[1]]}](#pid-{person[m[1]]})", body)

    marriage = {}
    for father, mother, year, place, children, more in FAMILIES:
        if father and mother:
            marriage[father, mother] = add(d.Relation(type="spouse", person_a_id=person[father], person_b_id=person[mother],
                                                     marriage_year=year, marriage_place=place, **more))
        for child in children:
            for parent in filter(None, (father, mother)):
                add(d.Relation(type="parent", person_a_id=person[parent], person_b_id=person[child]))

    # ── photos and faces ──
    root = add(d.LibraryRoot(name="Project", kind="project"))
    image, faces = {}, []
    for (key, file, people, _), row in zip(photo_jobs, PHOTOS):
        m, path = made[key], project / "images" / file
        image[key] = add(d.Image(
            path=str(path), source_path=str(path), root_id=root, rel_path=f"images/{file}", mtime=float(MTIME),
            exif_date=_ascii_dates(row[2])[1], scan_status="done" if people else "no_face", scanned_at=datetime.fromisoformat(WRITTEN),
            meta_json=json.dumps({"width": m["width"], "height": m["height"]}), content_hash=m["sha"],
            is_private=row[7].get("is_private", False)))
        faces += [(key, who, box) for who, box in zip(people, m["boxes"])]

    noise = add(d.Cluster(label=-1))
    seen: dict[str, int] = {}
    for key, who, _ in faces:
        if (key, who) not in UNNAMED:
            seen[who] = seen.get(who, 0) + 1
    cluster = {}
    for who, times in sorted(seen.items(), key=lambda x: (x[0][0] == "?", -x[1], x[0])):
        if who[0] != "?" or times > 1:      # a stranger seen twice is a group without a name
            cluster[who] = add(d.Cluster(label=len(cluster), person_id=person.get(who)))
    for key, who, box in faces:
        face = add(d.Face(image_id=image[key], bbox_json=json.dumps(box), embedding=_embedding(who, f"{key}/{who}"),
                          det_score=round(random.Random(pics.seed_of(key + who)).uniform(0.71, 0.93), 3),
                          cluster_id=noise if (key, who) in UNNAMED else cluster.get(who, noise)))
        if who in cluster and who in person and (key, who) not in UNNAMED:
            p = s.get(d.Person, person[who])
            p.thumbnail_face_id = p.thumbnail_face_id or face

    # ── documents, sources, events, notes ──
    document = {}

    def make_document(key, kind, title, date, people, description, more, **file):
        document[key] = add(d.Document(
            person_id=person[people[0]], doc_type=kind, title=title, date=date, year=date and int(date[:4]),
            description=text(description), is_private=more.get("is_private", False), **file))
        for who in people:
            add(d.DocumentPerson(document_id=document[key], person_id=person[who]))

    for key, kind, title, date, people, pages, description, more in SCANS:
        make_document(key, kind, title, date, people, description, more,
                      stored_name=f"{key}-1.jpg", filename=f"{_slug(title)}.jpg", mime_type="image/jpeg")
        for n in range(2, len(pages) + 1):
            add(d.DocumentFile(document_id=document[key], stored_name=f"{key}-{n}.jpg", sort_order=n - 2,
                               filename=f"{_slug(title)}-{n}.jpg", mime_type="image/jpeg"))
    for key, kind, title, date, people, body, description, more in TEXTS:
        stored = project / "documents" / f"{key}.md"
        stored.write_text(text(body), encoding="utf-8")
        make_document(key, kind, title, date, people, description, more,
                      stored_name=stored.name, filename=f"{_slug(title)}.md", mime_type="text/markdown", is_text=True)
        for n, photo in enumerate(more.get("photos", [])):
            add(d.DocumentImage(document_id=document[key], image_id=image[photo], sort_order=n,
                                caption=next(p[1] for p in PHOTOS if p[0] == photo)))

    source = {}
    for key, title, kind, author, year, location, more in SOURCES:
        more = dict(more)
        linked = more.pop("document", None)
        source[key] = add(d.Source(title=title, source_type=kind, author=author, year=year, location=location,
                                   document_id=linked and document[linked], **more))
    for key, *_, more in TEXTS:
        for n, cited in enumerate(more.get("cites", []), 1):
            add(d.DocumentCitation(document_id=document[key], source_id=source[cited], marker=n))
    add(d.DocumentDescriptionCitation(document_id=document["anyakonyv"], source_id=source["anyakonyv1"], marker=1))
    add(d.DocumentNote(document_id=document["taborilap"], title="Olvasat",
                       content=text("„Kedves {rozalia}! Jól vagyok, a lovak is. Csókold a gyerekeket.”")))
    number = random.Random(7)
    for key, people, fact, detail in CITATIONS:
        for who in people:
            add(d.Citation(source_id=source[key], person_id=person[who], fact=fact,
                           detail=detail and detail.format(n=number.randrange(3, 190))))
    for couple, key in ((("ambrus", "borbala"), "anyakonyv1"), (("gabor", "anna"), "anyakonyv1"), (("odon", "judit"), "interju")):
        add(d.Citation(source_id=source[key], person_id=person[couple[0]], relation_id=marriage[couple], fact="marriage"))

    for _, title, date, place, people, shown, description, more in EVENTS:
        event = add(d.Event(event_type="custom", title=title, date=date, year=int(date[:4]), place=place,
                            description=text(description), is_private=more.get("is_private", False)))
        for n, who in enumerate(people):
            add(d.EventPerson(event_id=event, person_id=person[who], role="participant" if n else "primary", featured=n < 2))
        for photo in shown:
            add(d.EventImage(event_id=event, image_id=image[photo]))
        for n, cited in enumerate(more.get("cites", []), 1):
            add(d.EventDescriptionCitation(event_id=event, source_id=source[cited], marker=n))
    order: dict[str, int] = {}
    for who, title, body, cites, more in NOTES:
        order[who] = order.get(who, -1) + 1
        note = add(d.PersonNote(person_id=person[who], title=title, content=text(body), sort_order=order[who], **more))
        for n, cited in enumerate(cites, 1):
            add(d.NoteCitation(note_id=note, source_id=source[cited], marker=n))


# ── for the mock-up ───────────────────────────────────────────────────────────

def web(project: Path, dest: Path) -> dict:
    """Write what a relative may see as `family.json` with its files next to it.

    The tables keep the names and columns of the hub's package. Added for the page: `file` and
    `thumb` of a photo, `file` or `text` of a document, and `start`, the person to begin with.
    """
    from backend import hub_package
    dest = Path(dest)
    out = dest / "family.json"
    if dest.exists() and any(dest.iterdir()) and not out.is_file():
        raise SystemExit(f"not made by this script, left alone: {dest}")
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        package = work / "package.zip"
        built = hub_package.build(project / "photo_organizer.db", package, str(uuid.uuid5(NAMESPACE, "branch")),
                                  TITLE, work / "cache", published_at=WRITTEN + "+00:00")
        if built.left_out:
            raise SystemExit(f"some files could not be packed: {built.left_out}")
        with zipfile.ZipFile(package) as zf:
            zf.extractall(work / "package")
        data = {"title": TITLE, "published_at": WRITTEN} | _read_tables(work / "package")
        for folder in ("images", "thumbs", "documents"):
            shutil.rmtree(dest / folder, ignore_errors=True)
            shutil.copytree(work / "package" / folder, dest / folder,
                            ignore=shutil.ignore_patterns("*.md"))
    out.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return data


def _read_tables(package: Path) -> dict:
    import sqlite3
    from hub import package_format as fmt
    conn = sqlite3.connect(package / fmt.DATABASE)
    try:
        rows = fmt.read_rows(conn)
    finally:
        conn.close()
    tables = {t: [dict(zip(fmt.TABLES[t], r)) for r in rows[t]] for t in fmt.TABLES}
    # The hub keeps a nameless "?" where the tree needs a private person. Here nobody hangs
    # on them, so not even that is left.
    unseen = {p["id"] for p in tables["persons"] if p["is_placeholder"]}
    tables["persons"] = [p for p in tables["persons"] if p["id"] not in unseen]
    tables["relations"] = [r for r in tables["relations"] if not {r["person_a_id"], r["person_b_id"]} & unseen]
    for photo in tables["images"]:
        photo["file"], photo["thumb"] = f"images/{photo['stable_id']}.jpg", f"thumbs/{photo['stable_id']}.jpg"
    for face in tables["faces"]:
        face["box"] = json.loads(face.pop("bbox_json"))
    for page in tables["documents"] + tables["document_files"]:
        stored = page.pop("stored_name")
        if page.get("is_text"):
            page["text"] = (package / "documents" / stored).read_text(encoding="utf-8")
        else:
            page["file"] = f"documents/{stored}"
    first = next(p for p in PEOPLE if p[0] == START)
    tables["start"] = next(p["id"] for p in tables["persons"] if (p["last_name"], p["first_name"]) == first[1:3])
    return tables


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("folder", nargs="?", type=Path, help="app folder to put the project into")
    parser.add_argument("--web", type=Path, metavar="FOLDER", help="write the web data here")
    args = parser.parse_args()
    if not args.folder and not args.web:
        parser.error("name a folder, or --web and a folder")
    with tempfile.TemporaryDirectory() as tmp:
        project = build(args.folder or Path(tmp))
        if args.folder:
            print(project)
        if args.web:
            data = web(project, args.web)
            print(f"{args.web}: {len(data['persons'])} people, {len(data['images'])} photos")


if __name__ == "__main__":
    main()
