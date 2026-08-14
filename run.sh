#!/bin/bash

echo "=== Herika Store (HRS) - Meitu VIP+ Automation ==="

if [ ! -f "accounts.txt" ]; then
    echo "Error: File accounts.txt tidak ditemukan!"
    exit 1
fi

while IFS='|' read -r email password
do
    [[ -z "$email" ]] && continue
    
    echo "=========================================="
    echo "Memproses Akun: $email"
    echo "=========================================="

    echo "Memasukkan email..."
    adb shell input text "$email"
    sleep 1
    adb shell input keyevent 66
    sleep 3

    echo "Memasukkan sandi..."
    adb shell input text "$password"
    sleep 1
    adb shell input keyevent 66
    sleep 5

    echo "Menyetujui syarat dan layanan Google..."
    adb shell input tap 720 1800
    sleep 4

    echo "Akun $email selesai diproses. Lanjut ke akun berikutnya..."
    sleep 2

done < accounts.txt

echo "Semua akun telah selesai diproses oleh HRS Automation!"
