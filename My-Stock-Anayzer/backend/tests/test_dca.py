from stock_service import tom_nash_recommendation, tom_nash_signal


def test_deep_dip_is_double():
    rec = tom_nash_recommendation(last_close=75.0, year_high=100.0)
    assert rec == {"action": "2xDCA", "weight": 2.0}


def test_exactly_minus_20_is_double():
    rec = tom_nash_recommendation(last_close=80.0, year_high=100.0)
    assert rec == {"action": "2xDCA", "weight": 2.0}


def test_mid_range_is_baseline():
    rec = tom_nash_recommendation(last_close=88.0, year_high=100.0)
    assert rec == {"action": "DCA", "weight": 1.0}


def test_exactly_minus_5_is_half():
    rec = tom_nash_recommendation(last_close=95.0, year_high=100.0)
    assert rec == {"action": "1/2 DCA", "weight": 0.5}


def test_near_high_is_half():
    rec = tom_nash_recommendation(last_close=98.0, year_high=100.0)
    assert rec == {"action": "1/2 DCA", "weight": 0.5}


def test_none_close_is_unknown():
    assert tom_nash_recommendation(last_close=None, year_high=100.0) == {
        "action": None, "weight": None}


def test_none_high_is_unknown():
    assert tom_nash_recommendation(last_close=50.0, year_high=None) == {
        "action": None, "weight": None}


def test_zero_high_is_unknown():
    assert tom_nash_recommendation(last_close=50.0, year_high=0) == {
        "action": None, "weight": None}


def test_at_year_high_is_half():
    rec = tom_nash_recommendation(last_close=100.0, year_high=100.0)
    assert rec == {"action": "1/2 DCA", "weight": 0.5}


def test_signal_wrapper_preserves_strings():
    assert tom_nash_signal(75.0, 100.0) == "2xDCA"
    assert tom_nash_signal(88.0, 100.0) == "DCA"
    assert tom_nash_signal(98.0, 100.0) == "1/2 DCA"
    assert tom_nash_signal(None, 100.0) is None
